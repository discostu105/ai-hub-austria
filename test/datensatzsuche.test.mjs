// The search over the single datasets of data.gv.at: which rows get in, what is found, and when it says that nothing fits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, readJson } from '../scripts/lib.mjs';
import { bestLinks, filesOf, formatName, kindOf, loadSearchList, searchRow, writeSearchList } from '../scripts/datensaetze.mjs';
import { buildDatasets, createDatasets } from '../mcp/datasets.mjs';
import { buildIndex } from '../mcp/search.mjs';
import { searchCatalog, searchResources } from '../mcp/worker.mjs';

const PLACES = readJson(join(ROOT, 'geo', 'places.json'));
const engineOf = (list, resources = []) => createDatasets(JSON.parse(JSON.stringify(buildDatasets(list, resources, PLACES))), PLACES);
const row = (more) => ({ id: 'x', titel: 'Bäume', art: 'daten', herausgeber: 'Stadt', land: null, gemeinde: null, geaendert: new Date('2026-03-04'), lizenz: null, schlagwoerter: [], daten_url: null, links: ['https://x.at/a.csv'], formate: ['CSV'], links_tot: false, ...more });

test('Datensatzsuche: ein gepackter Fahrplan ist kein Textdokument, nur weil das Portal TXT sagt', () => {
  assert.equal(formatName('TXT', 'http://x.at/gtfs/gtfs.zip'), 'ZIP');
  assert.equal(formatName('TXT', 'http://x.at/liesmich.txt'), 'TXT');
  assert.equal(formatName('CSV', 'http://x.at/daten.zip'), 'CSV', 'eine gepackte CSV-Datei bleibt CSV');
  const files = filesOf({ distributions: [{ access_url: ['http://x.at/gtfs.zip'], format: { label: 'TXT' } }, { access_url: ['http://x.at/stops.txt'], format: { label: 'TXT' } }] });
  assert.equal(kindOf('Fahrplandaten GTFS', files), 'daten');
});

test('Datensatzsuche: Daten und Kartendienste kommen hinein, Budgets, Kundmachungen und tote Links nicht', () => {
  assert.deepEqual(searchRow(row()), { id: 'x', title: 'Bäume', publisher: 'Stadt', land: undefined, place: undefined, updated: '2026-03-04', license: undefined, keywords: [], links: [['CSV', 'https://x.at/a.csv']], files: undefined });
  assert.ok(searchRow(row({ art: 'dokument', links: ['https://x.at/karte?service=WMS'], formate: [null] })));
  for (const no of [{ art: 'budget' }, { art: 'dokument', formate: ['PDF'] }, { links_tot: true }, { titel: null }, { titel: 'Preiskundmachung für 3 Sorten Zigarren' }, { titel: 'ZT-1600 Arbeitsrichtlinie Maschinen' }]) assert.equal(searchRow(row(no)), null, JSON.stringify(no));
  assert.deepEqual(searchRow(row({ schlagwoerter: ['HVD', 'Baum', 'national'] })).keywords, ['Baum']);
});

test('Datensatzsuche: zuerst die Datei mit den Daten, dann je Format eine Adresse', () => {
  const files = [['a.pdf', 'PDF'], ['b.csv', 'CSV'], ['c.csv', 'CSV'], ['d', 'WMS'], ['e.geojson', 'GEOJSON'], ['f.gpkg', 'GPKG']].map(([url, format]) => ({ url, format }));
  assert.deepEqual(bestLinks(files, 'c.csv').map((f) => f.url), ['c.csv', 'd', 'e.geojson']);
});

test('Datensatzsuche: eine plötzlich halb leere Liste ersetzt die alte nicht', () => {
  const dir = mkdtempSync(join(tmpdir(), 'liste-'));
  try {
    const file = join(dir, 'liste.json');
    const rows = ['c', 'a', 'b', 'd'].map((id) => row({ id }));
    assert.equal(writeSearchList(rows, '2026-01-01', file), 4);
    assert.deepEqual(readJson(file).datasets.map((d) => d.id), ['a', 'b', 'c', 'd']);
    assert.equal(readFileSync(file, 'utf8').split('\n').length, 7, 'eine Zeile je Datensatz');
    assert.equal(writeSearchList(rows.slice(0, 1), '2026-01-08', file), 4);
    assert.equal(readJson(file).date, '2026-01-01');
  } finally { rmSync(dir, { recursive: true }); }
});

const small = { date: '2026-01-01', datasets: [
  { id: 'f24', title: 'Felder Österreich 2024', publisher: 'AMA', keywords: [], links: [['CSV', 'https://x.at/24.csv']] },
  { id: 'f26', title: 'Felder Österreich 2026-1', publisher: 'AMA', keywords: [], links: [['CSV', 'https://x.at/26.csv']], files: 4 },
  { id: 'f25', title: 'Felder Österreich 2025', publisher: 'AMA', keywords: [], links: [] },
  { id: 'a-graz', title: 'Apotheken Graz', keywords: ['Gesundheit'], links: [] },
  { id: 'a-linz', title: 'Apotheken', publisher: 'Linz', land: 'Oberösterreich', place: 'Linz', keywords: [], links: [] },
  { id: 'hq30', title: 'Überflutungsflächen HQ30', publisher: 'BMLUK', keywords: ['Hochwasser'], links: [] },
  { id: 'hq100', title: 'Überflutungsflächen HQ100', publisher: 'BMLUK', keywords: ['Hochwasser'], links: [] },
] };

test('Datensatzsuche: Jahrgänge sind ein Datensatz, das Jahr in der Frage wählt aus', () => {
  const engine = engineOf(small);
  const find = (q) => engine.search(q).map((h) => [engine.row(h.n).name, h.editions]);
  assert.deepEqual(find('Felder'), [['f26', 2]]);
  assert.deepEqual(find('Felder 2024'), [['f24', 2]]);
  assert.deepEqual(find('Hochwasser').map(([id]) => id).sort(), ['hq100', 'hq30'], 'HQ30 und HQ100 sind zweierlei');
  const [hit] = engine.search('Felder');
  assert.deepEqual(engine.row(hit.n), { entry_id: 'data-gv-at', kind: 'dataset', name: 'f26', title: 'Felder Österreich 2026-1', publisher: 'AMA', files: [{ format: 'CSV', url: 'https://x.at/26.csv' }], all_files: 4, page: 'https://www.data.gv.at/datasets/f26' });
});

test('Datensatzsuche: der Ort zählt, auch wenn er nur im Titel steht', () => {
  const engine = engineOf(small);
  const first = (q) => engine.row(engine.search(q)[0].n).name;
  assert.equal(first('Apotheken Steiermark'), 'a-graz');
  assert.equal(first('Apotheken Oberösterreich'), 'a-linz');
  assert.equal(first('pharmacies Upper Austria'), 'a-linz');
});

const item = { id: 'ama', name: 'Agrarmarkt', type: 'api', summary: 'Felder und Hofstellen', provider: { name: 'AMA' }, tags: ['landwirtschaft'], urls: { home: 'https://x.at' }, access: { auth: 'none' }, status: { state: 'live' }, score: 1, land: 'AT' };
const inside = [['ama', 'dataset', 'f26', 'Felder Österreich 2026-1'], ['ama', 'layer', 'hof', 'Hofstellen']];

test('Datensatzsuche: ein Datensatz eines Eintrags kommt einmal, mit Verweis auf den Eintrag', () => {
  const engine = engineOf(small, inside);
  const index = buildIndex([item], inside, PLACES);
  const { results, match } = searchResources(index, inside, { query: 'Felder' }, engine);
  assert.equal(match, undefined);
  assert.deepEqual(results.map((r) => [r.entry_id, r.entry_name, r.name, r.other_editions]), [['ama', 'Agrarmarkt', 'f26', 2]]);
  assert.deepEqual(searchResources(index, inside, { query: 'Apotheken', entry_id: 'ama' }, engine).results, []);
  assert.deepEqual(searchResources(index, inside, { query: 'Hofstellen' }, null).results.map((r) => r.name), ['hof'], 'geht auch ohne die Liste');
});

test('Datensatzsuche: die Antwort sagt, wenn nichts passt', () => {
  const engine = engineOf(small, inside);
  const index = buildIndex([item], inside, PLACES);
  const weak = searchResources(index, inside, { query: 'Apotheken Öffnungszeiten Nachtdienst' }, engine);
  assert.equal(weak.match, 'weak');
  assert.match(weak.hint, /nothing found for "Öffnungszeiten", "Nachtdienst"/);
  assert.match(weak.hint, /datensaetze\.parquet/);
  assert.ok(weak.results.length <= 3 && weak.results[0].missing.length === 2);
  assert.match(searchResources(index, inside, { query: 'qqqxyz' }, engine).hint, /^Nothing fits/);
  const catalog = searchCatalog(index, inside, { query: 'Apotheken Graz' }, engine);
  assert.deepEqual([catalog.results, catalog.matching_datasets[0].title], [[], 'Apotheken Graz']);
  assert.match(catalog.hint, /matching_datasets fit/);
  assert.equal(searchCatalog(index, inside, { query: 'Apotheken Graz', type: 'project' }, engine).matching_datasets, undefined);
  assert.equal(searchCatalog(index, inside, { query: 'Felder' }, engine).match, undefined);
});

// The portal changes every week, so single questions may slip without stopping the daily update.
const questions = readJson(join(ROOT, 'test', 'fixtures', 'datensatz-fragen.json'));
const real = engineOf(loadSearchList());
test('Datensatzsuche: neun von zehn Fragen finden ihren Datensatz unter den ersten fünf', (t) => {
  const all = [...questions.tuned, ...questions.holdout, ...questions.holdout2];
  const missed = all.filter(([question, wanted]) => !real.search(question, { limit: 5 }).map((h) => real.row(h.n)).some((r) => new RegExp(wanted).test(`${r.title} | ${r.publisher}`))).map(([q]) => q);
  for (const q of missed) t.diagnostic(`missed "${q}"`);
  assert.ok(missed.length <= all.length * 0.1, missed.join('; '));
});

test('Datensatzsuche: was es nicht gibt, wird nicht als Treffer ausgegeben', () => {
  for (const question of questions.nothing) assert.ok(real.search(question).every((h) => h.cover < 0.6), question);
});
