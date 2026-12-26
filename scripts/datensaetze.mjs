// Index of all datasets at data.gv.at, one row per dataset, as one Parquet file per week. links.mjs reads the datasets
// and calls writeSnapshot(). The files are too large for the Git history, so the pipeline uploads them to GitHub Releases,
// one release per year, and only then takes over the list in catalog/datensaetze.json. The website needs nothing but this list.
// The rows that lead to data also go into catalog/datensatzsuche.json, shortened. The search of the MCP server is built from it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { parquetWriteBuffer } from 'hyparquet-writer';
import { CATALOG, ROOT, isPublicHttpsUrl, readJson, writeJson } from './lib.mjs';
import { clean, normalizePublisher } from './describe.mjs';
import { placeFinder } from './gemeinden.mjs';

const OUT = join(ROOT, 'index');
const MAX_AGE_DAYS = 7;
// What the search API has to deliver for one row.
export const FIELDS = 'id,title,description,publisher.name,catalog.id,keywords.label,categories.id,issued,modified,distributions.access_url,distributions.download_url,distributions.format,distributions.license';

const first = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && x.trim());
export const german = (t) => (typeof t === 'string' ? t : t?.de ?? Object.values(t ?? {})[0] ?? '');
// Many datasets still link to plain http. The rules for public addresses are the same.
export const isPublicUrl = (url) => isPublicHttpsUrl(String(url).replace(/^http:/i, 'https:'));

// The portal writes the same format in several ways, and leaves it out for one file in sixteen.
const FORMATS = {
  'ESRI SHAPE': 'SHP', SHAPE: 'SHP', SHAPEFILE: 'SHP', 'EXCEL XLSX': 'XLSX', 'EXCEL XLS': 'XLS', 'PLAIN TEXT': 'TXT', GEOPACKAGE: 'GPKG', JPEG: 'JPG', TIF: 'TIFF', HTM: 'HTML', XHTML: 'HTML', SHTML: 'HTML', 'POWERPOINT PPTX': 'PPTX',
  'XYZ CHEMICAL FILE': 'XYZ', 'WORD DOCX': 'DOCX', 'WORD DOC': 'DOC', DBASE: 'DBF', 'ATOM FEED': 'ATOM', 'RSS FEED': 'RSS', 'CSV-DATEI': 'CSV',
};
// Endings of programs on a server say nothing about what they deliver.
const PROGRAMS = new Set(['PHP', 'ASHX', 'ASP', 'ASPX', 'JSP', 'WXE', 'SEARCH']);
// "TXT" is also what the portal says about a packed timetable. If the address ends in one of these, the address is right.
const CLEAR_ENDINGS = new Set(['ZIP', 'CSV', 'JSON', 'GEOJSON', 'GPKG', 'XLSX', 'XLS', 'XML']);
export function formatName(label, url = '') {
  const ending = /\.([a-z][a-z0-9]{1,7})$/i.exec(URL.parse(url)?.pathname ?? '')?.[1].toUpperCase();
  const name = clean(label, 40).toUpperCase().replace(/^\./, '').replace(/\s*\(W[FM]S\)$/, '').replace(/^EXTERNAL$/, '') || (PROGRAMS.has(ending) ? '' : ending);
  const format = name ? FORMATS[name] ?? name : null;
  return format === 'TXT' && CLEAR_ENDINGS.has(ending) ? ending : format;
}

// Every address of a dataset once, in the order of the portal, only those that can be called.
export function filesOf(raw) {
  const files = new Map();
  for (const d of raw.distributions ?? []) {
    for (const u of [...first(d.access_url), ...first(d.download_url)]) {
      // Some addresses were copied out of a web page together with its escapes.
      const url = u.trim().replaceAll('&amp;', '&');
      if (isPublicUrl(url) && !files.get(url)) files.set(url, formatName(d.format?.label, url));
    }
  }
  return [...files].map(([url, format]) => ({ url, format }));
}

// The file with the data itself. Statistik Austria lists its code lists and column names as files of their own, often first.
// Others add a description or a picture, or the parts that belong to a shapefile.
const CODE_LIST = /_(?:HEADER|C-[^/]*)\.csv$/i;
const PARTS = new Set(['SHX', 'PRJ', 'CPG', 'TFW', 'XSD']);
const READING = new Set(['PDF', 'HTML', 'DOC', 'DOCX', 'ODT', 'ODF', 'RTF', 'PPTX', 'ODP', 'TXT', 'PNG', 'JPG', 'GIF', 'SVG', 'WMS']);
// Two servers for documents that public bodies have to publish. The cloud of the municipalities puts a JSON or XML file with
// title and keywords next to each document, the server of the federation packs its documents into ZIP files.
const DESCRIBES = (f) => /^https?:\/\/[^/]+\.gemeindecloud\.at\//i.test(f.url) && (f.format === 'JSON' || f.format === 'XML');
const PACKED = (f) => /^https?:\/\/ifg\.datenservices\.gv\.at\//i.test(f.url) && f.format === 'ZIP';
const isData = (f) => Boolean(f.format) && !READING.has(f.format) && !PACKED(f);
const ownFiles = (files) => files.filter((f) => !CODE_LIST.test(f.url) && !PARTS.has(f.format) && !DESCRIBES(f));
// Several files of one format are several parts or years. Picking one of them would be a guess, so there is no answer then.
export function mainFile(files) {
  const own = ownFiles(files);
  const choice = own.some(isData) ? own.filter(isData) : own;
  return choice.find((f) => choice.filter((g) => g.format === f.format).length === 1)?.url ?? null;
}

// What a row leads to. Most rows are budgets, and many others have a document but no data.
const BUDGET = /^(?:Rechnungsabschluss|Voranschlag) /;
export function kindOf(title, files) {
  if (BUDGET.test(title)) return 'budget';
  if (!files.length) return 'ohne_link';
  const own = ownFiles(files);
  return own.some(isData) ? 'daten' : own.some((f) => f.format) ? 'dokument' : 'unklar';
}

// Some dates carry a stray character in front. A day that does not exist is no date.
export function day(value) {
  const text = /(\d{4}-\d\d-\d\d)/.exec(String(value ?? ''))?.[1];
  const date = new Date(`${text}T00:00:00Z`);
  return text && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? date : null;
}

// The same licence has several addresses: with http, with the language of the page, or as a code of the EU.
export function licenceUrl(license) {
  const url = clean(typeof license === 'string' ? license : license?.resource ?? license?.id, 1000);
  const eu = /\/authority\/licence\/CC_(BY(?:NC|ND|SA)*)_(\d)_(\d)$/.exec(url);
  if (eu) return `https://creativecommons.org/licenses/${eu[1].toLowerCase().match(/../g).join('-')}/${eu[2]}.${eu[3]}/`;
  return url.replace(/^https?:\/\/(?:www\.)?(creativecommons\.org\/.*?)(?:\/(?:deed|legalcode)[.\w-]*)?\/?$/, 'https://$1/') || null;
}

// Column, type and meaning. The names match orte.csv, so that both can be joined over gkz.
export const COLUMNS = [
  ['id', 'text', 'Kennung, die Seite dazu ist https://www.data.gv.at/datasets/{id}'],
  ['titel', 'text', 'Titel'],
  ['beschreibung', 'text', 'Beschreibung, höchstens 2.000 Zeichen'],
  ['herausgeber', 'text', 'Herausgeber in einheitlicher Schreibweise'],
  ['herausgeber_original', 'text', 'Herausgeber, wie er auf data.gv.at steht'],
  ['art', 'text', 'daten, dokument (nur Dokumente oder Bilder), budget (Gemeindebudget), unklar oder ohne_link'],
  ['ebene', 'text', 'bund, land, bezirk, gemeinde oder weitere'],
  ['gkz', 'int', 'Gemeindekennziffer, wenn eine Gemeinde der Herausgeber ist'],
  ['gemeinde', 'text', 'Amtlicher Name zur Kennziffer'],
  ['land', 'text', 'Bundesland von Land, Bezirk oder Gemeinde'],
  ['katalog', 'text', 'Teilkatalog, aus dem data.gv.at den Datensatz hat'],
  ['themen', 'list', 'Themen als EU-Kürzel, etwa ENVI für Umwelt'],
  ['schlagwoerter', 'list', 'Schlagwörter'],
  ['veroeffentlicht', 'date', 'Veröffentlicht am, oft leer'],
  ['geaendert', 'date', 'Zuletzt geändert am'],
  ['lizenz', 'text', 'Adresse der Lizenz, bei Creative Commons vereinheitlicht'],
  ['daten_url', 'text', 'Die Datei mit den eigentlichen Daten. Leer, wenn mehrere infrage kommen'],
  ['links', 'list', 'Alle Adressen'],
  ['formate', 'list', 'Format zu jeder Adresse, in derselben Reihenfolge'],
  ['links_tot', 'bool', 'Wahr, wenn alle Adressen auf Server zeigen, die es nicht gibt'],
];

// places: catalog/orte.json, gone: host names without an address.
export function rowMaker(places, gone = new Set()) {
  const find = placeFinder(places);
  const byCode = new Map(places.map((p) => [p.code, p]));
  return (raw) => {
    const files = filesOf(raw);
    const urls = files.map((f) => f.url);
    const titel = clean(german(raw.title), 500);
    const original = clean(raw.publisher?.name, 300);
    const known = normalizePublisher(original);
    const place = byCode.get(find(original, titel, urls));
    const licences = (raw.distributions ?? []).map((d) => licenceUrl(d.license)).filter(Boolean);
    return {
      id: String(raw.id),
      titel: titel || null,
      beschreibung: clean(german(raw.description), 2000) || null,
      herausgeber: known?.name ?? null,
      herausgeber_original: original || null,
      art: kindOf(titel, files),
      ebene: place ? 'gemeinde' : /^(BH|Bezirkshauptmannschaft) /.test(known?.name) ? 'bezirk' : known?.level ?? null,
      gkz: place ? Number(place.code) : null,
      gemeinde: place?.name ?? null,
      land: place?.state ?? known?.land ?? null,
      katalog: raw.catalog?.id ?? null,
      themen: [...new Set((raw.categories ?? []).map((c) => c?.id).filter(Boolean))],
      schlagwoerter: [...new Set((raw.keywords ?? []).map((k) => clean(k?.label, 100)).filter(Boolean))],
      veroeffentlicht: day(raw.issued),
      geaendert: day(raw.modified),
      lizenz: licences[0] ?? null,
      daten_url: mainFile(files),
      links: urls,
      formate: files.map((f) => f.format),
      links_tot: urls.length ? urls.every((u) => gone.has(new URL(u).hostname)) : null,
    };
  };
}

// The rows an agent may want to find: they have data, or a map service, which counts as a picture above.
const SERVICES = new Set(['WMS', 'WMTS', 'WFS']);
const isService = (f) => SERVICES.has(f.format) || /[?&]service=w(?:ms|mts|fs)\b/i.test(f.url);
const MAX_LINKS = 3;
// Marks for the machinery of the EU, on hundreds of datasets that have nothing in common.
const EMPTY_KEYWORDS = /^(?:hvd|high.?value.?datasets?|national|regional|lokal|inspire(?:identifiziert)?|opendata|open data|ogd|daten|österreich)$/i;

// Notices, guidelines and tenders that the state publishes as XML. They are texts, but look like data.
const NOTICES = /^Preiskundmachung|^Kundmachung des|^Metadatensatz zur Kerndaten|^Lieferung von \d|Arbeitsrichtlinie|Verhandlungsschrift/;

// The links worth calling: the file with the data first, then one address per format.
export function bestLinks(files, main = mainFile(files)) {
  const own = ownFiles(files);
  const useful = own.filter((f) => isData(f) || isService(f));
  const seen = new Set();
  return [...useful.filter((f) => f.url === main), ...useful.filter((f) => f.format), ...useful, ...own]
    .filter((f) => !seen.has(f.format) && seen.add(f.format)).slice(0, MAX_LINKS);
}

// One row of the index in the short form the search needs, or null if it leads to no data.
export function searchRow(row) {
  const files = row.links.map((url, i) => ({ url, format: row.formate[i] ?? null }));
  if (!row.titel || row.links_tot || row.art === 'budget' || NOTICES.test(row.titel) || !(row.art === 'daten' || files.some(isService))) return null;
  const links = bestLinks(files, row.daten_url);
  return {
    id: row.id,
    title: clean(row.titel, 160),
    publisher: row.herausgeber ?? undefined,
    land: row.land ?? undefined,
    place: row.gemeinde ?? undefined,
    updated: row.geaendert?.toISOString().slice(0, 10),
    license: row.lizenz ?? undefined,
    keywords: row.schlagwoerter.filter((k) => k.length <= 40 && !EMPTY_KEYWORDS.test(k)).slice(0, 12),
    links: links.map((f) => [f.format ?? '', f.url]),
    files: files.length > links.length ? files.length : undefined,
  };
}

// One line per dataset, in a fixed order, so that Git stores only what has changed.
export const SEARCH_FILE = join(CATALOG, 'datensatzsuche.json');
export function writeSearchList(rows, date, file = SEARCH_FILE) {
  const list = rows.map(searchRow).filter(Boolean).sort((a, b) => (a.id < b.id ? -1 : 1));
  // Half of the datasets do not vanish within a week. Then the portal has a problem, and the old list stays.
  const before = readJson(file, { datasets: [] }).datasets.length;
  if (list.length < before / 2) { console.warn(`Datensatzsuche: nur ${list.length} statt ${before} Datensätze, die alte Liste bleibt.`); return before; }
  writeFileSync(file, `{"date":${JSON.stringify(date)},"datasets":[\n${list.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
  return list.length;
}
export const loadSearchList = () => readJson(SEARCH_FILE, { datasets: [] });

const TEXT = { type: 'BYTE_ARRAY', converted_type: 'UTF8', repetition_type: 'OPTIONAL' };
const SCHEMA = {
  text: (name) => [{ name, ...TEXT }],
  int: (name) => [{ name, type: 'INT32', repetition_type: 'OPTIONAL' }],
  date: (name) => [{ name, type: 'INT32', converted_type: 'DATE', repetition_type: 'OPTIONAL' }],
  bool: (name) => [{ name, type: 'BOOLEAN', repetition_type: 'OPTIONAL' }],
  list: (name) => [
    { name, repetition_type: 'OPTIONAL', converted_type: 'LIST', num_children: 1 },
    { name: 'list', repetition_type: 'REPEATED', num_children: 1 },
    { name: 'element', ...TEXT },
  ],
};

export function toParquet(rows, date) {
  // Similar rows next to each other compress better, and the same data always gives the same file.
  const key = (r) => `${r.katalog}\t${r.herausgeber}\t${r.titel}\t${r.id}`;
  const sorted = rows.map((r) => [key(r), r]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, r]) => r);
  return Buffer.from(parquetWriteBuffer({
    columnData: COLUMNS.map(([name]) => ({ name, data: sorted.map((r) => r[name]) })),
    schema: [{ name: 'root', num_children: COLUMNS.length }, ...COLUMNS.flatMap(([name, type]) => SCHEMA[type](name))],
    codec: 'ZSTD',
    compressors: { ZSTD: (bytes) => zstdCompressSync(bytes) },
    rowGroupSize: 100000,
    kvMetadata: [{ key: 'stand', value: date }, { key: 'quelle', value: 'data.gv.at, aufbereitet von agenthub.at' }],
  }));
}

// All snapshots that are online, newest first.
export const loadSnapshots = () => readJson(join(CATALOG, 'datensaetze.json'), []);
export const snapshotDue = (list, now = new Date()) => !list.length || now - Date.parse(list[0].date) >= MAX_AGE_DAYS * 86400000;

// Writes the file and the list as it looks once the file is online.
export function writeSnapshot(raws, gone, date, { out = OUT, known = loadSnapshots(), search } = {}) {
  const { places } = readJson(join(CATALOG, 'orte.json'));
  const rows = raws.map(rowMaker(places, gone));
  const bytes = toParquet(rows, date);
  const release = `datensaetze-${date.slice(0, 4)}`;
  const file = `datensaetze-${date}.parquet`;
  const art = {};
  for (const r of rows) art[r.art] = (art[r.art] ?? 0) + 1;
  const { repo } = readJson(join(ROOT, 'site.config.json'));
  const snapshot = { date, rows: rows.length, bytes: bytes.length, dead: rows.filter((r) => r.links_tot).length, art, release, file, url: `${repo}/releases/download/${release}/${file}` };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, file), bytes);
  writeJson(join(out, 'datensaetze.json'), [snapshot, ...known.filter((s) => s.date !== date)]);
  if (search) writeSearchList(rows, date, search);
  return snapshot;
}
