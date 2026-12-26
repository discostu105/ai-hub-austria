// Builds the static site, the JSON API and llms.txt into dist/.
import { FILE as BLOCKS_FILE, reuseOf } from './bausteine.mjs';
import { blocksFor, blocksPage, useSection } from './bausteinseiten.mjs';
import { cpSync, mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ROOT, CATALOG, loadEntries, catalogErrors, readJson, writeJson, slugify } from './lib.mjs';
import { readChanges } from './changes.mjs';
import { buildIndex } from '../mcp/search.mjs';
import { buildDatasets } from '../mcp/datasets.mjs';
import { LIVE_FOR } from '../mcp/live.mjs';
import { placesCsv, PLACE_CREDIT } from '../mcp/orte.mjs';
import { loadPlaceData, placeFinder } from './gemeinden.mjs';
import { COLUMNS, loadSearchList, loadSnapshots } from './datensaetze.mjs';
import { loadFigures } from './kennzahlen.mjs';
import { finder, placeData, placeOf, placeIndex, placePage, placeSlugs } from './ortsseiten.mjs';
import { exampleIndex, examplePages } from './beispielseiten.mjs';
import { introPage } from './einstieg.mjs';
import { SIZE, previewSvgs, renderPreviews } from './vorschau.mjs';
import { legalPages, sitemap } from './rechtliches.mjs';
import { loadOsm, osmOf, OSM_LABEL } from './osm.mjs';
import { loadRecipes, publishedCalls, guideMarkdown } from './recipes.mjs';

const DIST = join(ROOT, 'dist');
const config = readJson(join(ROOT, 'site.config.json'));
const SITE_URL = (process.env.SITE_URL ?? config.url).replace(/\/$/, '');
const MCP_URL = process.env.MCP_URL ?? config.mcp_url;

const TYPE_LABEL = { api: 'API', 'data-service': 'Datendienst', baustein: 'Baustein', project: 'Anwendung', product: 'Produkt' };
// Projects stand on two shelves: building blocks others can use, and applications to look at.
const shelfOf = (e) => (e.reuse ? 'baustein' : e.type);
const isSource = (e) => e.type === 'api' || e.type === 'data-service';
const LEVEL_LABEL = { eu: 'EU', bund: 'Bund', land: 'Länder', gemeinde: 'Gemeinde', forschung: 'Forschung', community: 'Community', unternehmen: 'Unternehmen' };
const AUTH_LABEL = { none: 'ohne Anmeldung', 'api-key': 'API-Key nötig', registration: 'Registrierung nötig', oauth: 'OAuth', unknown: 'unbekannt' };
const STATUS_LABEL = { live: 'erreichbar', blocked: 'nicht prüfbar', degraded: 'Seite nicht gefunden', down: 'nicht erreichbar', moved: 'führt woandershin', unverified: 'noch ungeprüft' };

const GEO = readJson(join(ROOT, 'geo', 'laender.json')).laender;
const PLACES = readJson(join(ROOT, 'geo', 'places.json'));

// Themes group entries in the atlas. An entry takes the theme of its first tag that belongs to one.
export const THEMES = [
  { id: 'mobilitaet', label: 'Mobilität', color: '#5cc8ff', tags: ['öffi', 'bahn', 'mobilität', 'verkehr', 'treibstoff', 'fahrplan', 'e-mobilität', 'laden', 'abfahrtstafel', 'infoscreen'] },
  { id: 'recht', label: 'Recht und Politik', color: '#c79bff', tags: ['recht', 'gesetze', 'judikatur', 'parlament', 'politik', 'gesetzgebung', 'transparenz', 'civic-tech', 'formalisierung'] },
  { id: 'umwelt', label: 'Wetter und Umwelt', color: '#5ee0a0', tags: ['wetter', 'klima', 'wasser', 'pegel', 'umwelt', 'hochwasser', 'luftgüte', 'warnungen', 'hitze', 'landwirtschaft', 'fernerkundung'] },
  { id: 'geo', label: 'Karten und Geodaten', color: '#ffb454', tags: ['geodaten', 'karten', 'kataster', 'grundstücke', 'grenzen', 'adressen', 'verwaltungsgrenzen', 'flächenwidmung', 'raumordnung', 'postleitzahlen', 'vorwahlen'] },
  { id: 'energie', label: 'Energie', color: '#ffe66b', tags: ['energie', 'strompreis'] },
  { id: 'wirtschaft', label: 'Wirtschaft und Unternehmen', color: '#b5e853', tags: ['firmenbuch', 'unternehmen', 'wirtschaft', 'gewerbe', 'arbeitsmarkt'] },
  { id: 'verwaltung', label: 'Verwaltung und Finanzen', color: '#ff8fa3', tags: ['open-data', 'katalog', 'statistik', 'gemeinde', 'gemeinden', 'finanzen', 'budget', 'gemeindefinanzen', 'steuern', 'finanzonline', 'e-government', 'e-rechnung', 'signatur', 'stammdaten', 'bevölkerung', 'erp', 'buchhaltung', 'verwaltung', 'metadaten', 'stadt'] },
  { id: 'bildung', label: 'Bildung und Forschung', color: '#9db4ff', tags: ['bildung', 'schulen', 'hochschulen', 'lehre', 'weiterbildung', 'forschung', 'forschungsdaten', 'wissenschaft'] },
  { id: 'sicherheit', label: 'Sicherheit und Einsätze', color: '#ff7a59', tags: ['sicherheit', 'feuerwehr', 'einsätze', 'alarmierung', 'notruf', 'polizei', 'rettung', 'katastrophenschutz'] },
  { id: 'gesellschaft', label: 'Kultur, Freizeit und Gesundheit', color: '#7ad7d0', tags: ['kultur', 'kulturerbe', 'museen', 'gesundheit', 'gesellschaft', 'freizeit', 'sport'] },
  { id: 'weiteres', label: 'Weiteres', color: '#9aa7bd', tags: [] },
];

export function themeOf(tags) {
  for (const tag of tags) {
    const theme = THEMES.find((t) => t.tags.includes(tag));
    if (theme) return theme.id;
  }
  return 'weiteres';
}

// Maps the free-text region of an entry to a federal state, or to 'AT' for everything nationwide or unknown.
export function locate(region) {
  if (GEO[region]) return { land: region };
  if (PLACES[region]) return { land: PLACES[region].land, place: region };
  return { land: 'AT' };
}

// State capitals: entries that belong to a whole state are drawn around its capital on the night map.
const CAPITALS = { Wien: 'Wien', Niederösterreich: 'St. Pölten', Oberösterreich: 'Linz', Salzburg: 'Salzburg (Stadt)', Tirol: 'Innsbruck', Vorarlberg: 'Bregenz', Kärnten: 'Klagenfurt', Steiermark: 'Graz', Burgenland: 'Eisenstadt' };

const MAP = { k: 146, lon0: 9.45, lat1: 49.07, cos: Math.cos((47.7 * Math.PI) / 180), width: 765, height: 395 };
const project = ([lon, lat]) => [Number(((lon - MAP.lon0) * MAP.cos * MAP.k).toFixed(1)), Number(((MAP.lat1 - lat) * MAP.k).toFixed(1))];
const num = (n) => n.toLocaleString('de-AT');

// The small night map on the start page: state outlines and one light per municipality that publishes open data.
export function lightsData() {
  const lands = Object.values(GEO).map((rings) => rings.map((ring) => `M${ring.map((p) => project(p).join(' ')).join('L')}Z`).join(''));
  const lights = readJson(join(CATALOG, 'publishers.json'), []).filter((p) => p.level === 'gemeinde' && p.lon).map((p) => [...project([p.lon, p.lat]), p.count]);
  return { width: MAP.width, height: MAP.height, lands, lights };
}

// The same map as a picture for the header band of every other page. Dots of one size share a path; several paths
// per size let halos add up where municipalities lie close together.
export function nightSvg({ width, height, lands, lights }) {
  const bySize = new Map();
  lights.forEach(([x, y, count], i) => {
    const key = `${(0.5 + Math.sqrt(count) * 0.12).toFixed(1)}|${i % 5}`;
    bySize.set(key, `${bySize.get(key) ?? ''}M${x} ${y}h0`);
  });
  const dots = (size) => [...bySize].map(([key, d]) => `<path stroke-width="${size(Number(key.split('|')[0])).toFixed(1)}" d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><g fill="#111a30" fill-rule="evenodd" stroke="#3a4768" stroke-width=".8" stroke-linejoin="round">${lands.map((d) => `<path d="${d}"/>`).join('')}</g><g fill="none" stroke-linecap="round"><g stroke="#ffc464" stroke-opacity=".17">${dots((x) => x * 6)}</g><g stroke="#ffeec4">${dots((x) => x * 1.1 + 0.7)}</g></g></svg>`;
}

// Which part of the map a header band shows: the place or state an entry belongs to, otherwise the whole country.
const spot = (name) => { const [x, y] = project([PLACES[name].lon, PLACES[name].lat]); return { x: x / MAP.width, y: y / MAP.height }; };
export function viewOf({ land, place }) {
  if (place && PLACES[place]) return { ...spot(place), zoom: 3, label: place };
  if (land && land !== 'AT' && PLACES[CAPITALS[land]]) return { ...spot(CAPITALS[land]), zoom: 2.2, label: land };
  return { x: 0.5, y: 0.5, zoom: 0.95 };
}

const viewAt = ({ name, lon, lat }) => { const [x, y] = project([lon, lat]); return { x: x / MAP.width, y: y / MAP.height, zoom: 3, label: name }; };

// Ranking. Availability scales everything; on top come reuse by other entries, how well the entry documents itself,
// how recent it is and, for repositories, GitHub stars. Explained for readers on the page "Über".
const WEIGHT = { reuse: 30, substance: 20, fresh: 20, stars: 20 };
export function score(entry, status, metrics, dependents) {
  const available = { live: 1, unverified: 0.7, blocked: 0.6, moved: 0.2, degraded: 0.15, down: 0 }[status] ?? 0.6;
  const reuse = WEIGHT.reuse * Math.min(1, Math.log2(1 + dependents) / Math.log2(1 + 200));
  const substance = (entry.urls.docs || entry.urls.spec ? 6 : 0) + (entry.example ? 4 : 0) + (entry.access?.license || metrics?.license ? 4 : 0) + (entry.access?.auth && entry.access.auth !== 'unknown' ? 6 : 0);
  let fresh;
  let sum = 0;
  let max = WEIGHT.reuse + WEIGHT.substance + WEIGHT.fresh;
  if (metrics) {
    const age = (Date.now() - Date.parse(metrics.pushed ?? 0)) / 86400000;
    fresh = age < 90 ? 20 : age < 365 ? 12 : age < 1095 ? 5 : 0;
    max += WEIGHT.stars;
    sum += WEIGHT.stars * Math.min(1, Math.log10((metrics.stars ?? 0) + 1) / 3.5);
  } else if (entry.since) {
    const age = new Date().getFullYear() - entry.since;
    fresh = age <= 0 ? 20 : age === 1 ? 14 : age <= 3 ? 8 : age <= 6 ? 3 : 0;
  } else {
    // Sources without a date are judged by being reachable: a live API is current by definition.
    fresh = entry.type === 'api' || entry.type === 'data-service' ? 14 : 0;
  }
  sum += reuse + substance + fresh;
  return Math.round((100 * available * sum) / max);
}

export function assemble(entries, statusMap, metricsMap, blocks = {}) {
  const usedBy = new Map(entries.map((e) => [e.id, []]));
  for (const e of entries) for (const ref of e.builds_on ?? []) usedBy.get(ref)?.push(e.id);
  return entries
    .map((raw) => {
      // A tested address is an example call, even if nobody wrote one down.
      const e = raw.api?.test && !raw.example ? { ...raw, example: `curl "${raw.api.test}"` } : raw;
      const s = statusMap[e.id];
      // GitHub sometimes rate-limits the page check. If its API has just confirmed the repository, the entry exists.
      const status = s?.status === 'blocked' && metricsMap[e.id] && !metricsMap[e.id].archived ? 'live' : s?.status ?? 'unverified';
      return {
        ...e,
        ...locate(e.region),
        theme: themeOf(e.tags),
        year: e.since ?? (Number(String(metricsMap[e.id]?.created ?? '').slice(0, 4)) || null),
        status: { state: status, checked: s?.checked ?? null, archived: s?.archived === true, ...(status === 'moved' ? { moved_to: s.moved_to } : {}) },
        metrics: metricsMap[e.id] ?? null,
        ...(blocks[e.id] && !s?.archived ? { reuse: reuseOf(e, metricsMap[e.id], blocks[e.id]) ?? undefined } : {}),
        used_by: usedBy.get(e.id),
        score: score(e, status, metricsMap[e.id], usedBy.get(e.id).length),
      };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de'));
}

// Asset addresses carry a short content hash so browsers pick up a new version right after a deploy.
const assetVersion = {};
const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);
function assetText(name) {
  if (name === 'nacht.svg') return nightSvg(lightsData());
  const text = readFileSync(join(ROOT, 'site', name), 'utf8');
  // Imports between modules carry the version too, otherwise an old module could meet a new page.
  return name.endsWith('.js') ? text.replace(/(from '\.\/)([\w-]+\.js)'/g, (_, start, file) => `${start}${file}?v=${hash(assetText(file))}'`) : text;
}
function asset(root, name) {
  assetVersion[name] ??= hash(assetText(name));
  return `${root}assets/${name}?v=${assetVersion[name]}`;
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Line icons, one per theme plus a few for controls. They sit once in every page and are referenced with <use>.
const ICONS = {
  mobilitaet: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M8.500 21l1.500-4M15.500 21 14 17M9 14h.01M15 14h.01"/>',
  recht: '<path d="M12 4v16M8 20h8M5 7h14M5 7l-2.500 6a2.700 2.700 0 0 0 5 0zM19 7l-2.500 6a2.700 2.700 0 0 0 5 0z"/>',
  umwelt: '<path d="M7 18.500h10a4 4 0 0 0 .7-7.940A6 6 0 0 0 6.200 11.600 3.500 3.500 0 0 0 7 18.500z"/>',
  geo: '<path d="M9 4 3.500 6.500V20L9 17.500l6 2.500 5.500-2.500V4L15 6.500zM9 4v13.500M15 6.500V20"/>',
  energie: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  wirtschaft: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  verwaltung: '<path d="M4 20h16M5 9.500h14L12 4zM7 9.500V17M12 9.500V17M17 9.500V17M5 17h14"/>',
  bildung: '<path d="M2.500 9.500 12 5l9.500 4.500L12 14zM6.500 11.500V16c0 1.300 2.500 2.500 5.500 2.500s5.500-1.200 5.500-2.500v-4.500M21.500 9.500V15"/>',
  sicherheit: '<path d="M12 3l7.500 2.500V11c0 4.800-3 8.200-7.500 10-4.500-1.800-7.500-5.200-7.500-10V5.500zM12 8v5M12 16.200h.01"/>',
  gesellschaft: '<path d="M4 7h16a1 1 0 0 1 1 1v2.200a2 2 0 0 0 0 3.600V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2.200a2 2 0 0 0 0-3.600V8a1 1 0 0 1 1-1zM14 7v2M14 11v2M14 15v2"/>',
  weiteres: '<rect x="4" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="4" y="13.500" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.500"/>',
  suche: '<circle cx="11" cy="11" r="6.500"/><path d="m20 20-4.300-4.300"/>',
  filter: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  zu: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  winkel: '<path d="m6 9 6 6 6-6"/>',
};
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const SPRITE = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(ICONS).map(([id, body]) => `<symbol id="i-${id}" viewBox="0 0 24 24">${body}</symbol>`).join('')}</svg>`;

const LINKS = (list) => `<ul class="links">${list.map(([label, url, extra = ''], i) => `<li><a${i === 0 ? ' class="primary"' : ''} href="${esc(url)}"${extra}>${label}</a></li>`).join('')}</ul>`;
// Code to copy. The button appears once the script that serves it is running.
const codeBox = (label, text, cls = '') => `<figure class="code${cls && ` ${cls}`}"><figcaption>${label}<button type="button" class="copy" hidden>Kopieren</button></figcaption><pre tabindex="0"><code>${esc(text)}</code></pre></figure>`;
// Text pages: headings stand in the left column, everything else in the right one.
const section = (id, title, body) => `<section class="sec" id="${id}"><h2>${title}</h2><div class="secbody">${body}</div></section>`;

// Every page but the start page and the map: a band of the night map with the title, then the content.
function sub({ root, crumbs = '', title, tile: badge = '', lede = '', links = '', view = viewOf({}), cls = '', body }) {
  return `<main id="inhalt" class="sub">
<header class="band">
  <div class="bandmap" aria-hidden="true"><div style="--x:${(view.x * 100).toFixed(1)}%;--y:${(view.y * 100).toFixed(1)}%;--z:${view.zoom};background-image:url('${asset(root, 'nacht.svg')}')"></div>${view.label ? `<span class="here">${esc(view.label)}</span>` : ''}</div>
  <div class="bandin">
    ${crumbs ? `<p class="crumbs">${crumbs}</p>` : ''}
    <div class="dtitle">${badge}<h1>${title}</h1></div>
    ${lede ? `<p class="lede">${lede}</p>` : ''}
    ${links}
  </div>
</header>
<div class="wrap${cls && ` ${cls}`}">
${body}
</div>
</main>`;
}

// The menu holds what people come for: the catalog, places and examples, then one page for each kind of reader.
const NAV = [['katalog', 'Katalog', '#katalog'], ['ort', 'Orte', 'ort/'], ['beispiele', 'Beispiele', 'beispiele/'], ['einstieg', 'KI-Einstieg', 'einstieg/'], ['entwickler', 'Für Entwickler', 'entwickler/']];
// Other views of the catalog. They are linked beside its list and at the foot of every page; the menu marks "Katalog" on them.
const VIEWS = [['bausteine', 'Bausteine', 'bausteine/'], ['karte', 'Karte', 'atlas/']];
// Side pages about the data itself. They are linked from the foot of every page and explained on "Über", not in the menu.
const REPORTS = [
  ['lebensdauer', 'Was aus den Apps wurde', 'Wie viele der auf data.gv.at gemeldeten Anwendungen heute noch antworten.'],
  ['tote-links', 'Tote Links auf data.gv.at', 'Welche Datensätze auf Server verweisen, die es nicht gibt.'],
  ['aenderungen', 'Änderungen an den Quellen', 'Was die Quellen neu anbieten oder nicht mehr anbieten, auch als Feed.'],
];

// The site answers at several addresses (own domain, www, workers.dev). Every page names the one search engines should use.
export function canonical(html, address) {
  return html.includes('rel="canonical"') ? html : html.replace('</head>', `<link rel="canonical" href="${esc(address)}">\n<meta property="og:url" content="${esc(address)}">\n</head>`);
}
function addCanonical(dir, site) {
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!/(^|\/)index\.html$/.test(file)) continue;
    const path = join(dir, file);
    writeFileSync(path, canonical(readFileSync(path, 'utf8'), `${site}/${file.replace(/index\.html$/, '')}`));
  }
}

// Preview images are drawn once per build. Services keep an image by its address, so a new one gets a new address.
let previews = {};
function previewTags(id) {
  const p = previews[id];
  return p ? `<meta property="og:image" content="${SITE_URL}/vorschau/${id}.png?v=${p.version}">
<meta property="og:image:width" content="${SIZE.width}">
<meta property="og:image:height" content="${SIZE.height}">
<meta property="og:image:alt" content="${esc(p.alt)}">
<meta name="twitter:card" content="summary_large_image">
` : '';
}

function page({ title, description, root, body, bodyClass = '', active = '', head = '', image = 'start' }) {
  const nav = NAV.map(([id, label, href]) => `<a href="${root}${href}"${id === active ? ' aria-current="page"' : id === 'katalog' && VIEWS.some(([view]) => view === active) ? ' aria-current="true"' : ''}>${label}</a>`).join('\n    ');
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#0b1020">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="de_AT">
${previewTags(image)}<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 3 3'%3E%3Cpath fill='%23c8102e' d='M0 0h3v3H0z'/%3E%3Cpath fill='%23fff' d='M0 1h3v1H0z'/%3E%3C/svg%3E">
<link rel="preload" href="${root}assets/plex.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${asset(root, 'style.css')}">
<link rel="alternate" type="application/json" href="${root}api/v1/catalog.json" title="Katalog als JSON">
<link rel="alternate" type="application/atom+xml" href="${root}aenderungen.xml" title="Änderungen an den Quellen">
${head}</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<a class="skip" href="#inhalt">Zum Inhalt springen</a>
${SPRITE}
<header class="top">
  <div class="topin">
  <a class="brand" href="${root || './'}"><span class="flag" aria-hidden="true"></span>${esc(config.title)}</a>
  <nav id="nav" aria-label="Hauptnavigation" popover>
    ${nav}
  </nav>${/home|atlas-page/.test(bodyClass) ? '' : `
  <form class="jump" action="${root || './'}" method="get" role="search">${icon('suche')}<input name="q" type="search" placeholder="Suchen" aria-label="Katalog durchsuchen" autocomplete="off" data-search><kbd aria-hidden="true">/</kbd></form>`}
  <button type="button" class="menu" popovertarget="nav">Menü</button>
  </div>
</header>
${body}
<footer class="foot">
  <div class="footin">
  <p>Einträge werden automatisch gefunden und täglich geprüft. Beschreibungen können Fehler enthalten.</p>
  <p>${[...VIEWS, ['ueber', 'Über', 'ueber/']].map(([id, label, href]) => `<a href="${root}${href}"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join(' ')}</p>
  <p>${REPORTS.map(([id, label]) => `<a href="${root}${id}/"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join(' ')}</p>
  <p><a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a> <a href="${esc(config.repo)}/issues/new">Fehler melden</a> <a href="${esc(config.repo)}">Quellcode auf GitHub</a>${config.owner ? ` <a href="${root}impressum/">Impressum</a> <a href="${root}datenschutz/">Datenschutz</a>` : ''}</p>
  </div>
</footer>
<script src="${asset(root, 'keys.js')}" defer></script>
</body>
</html>
`;
}

function statusBadge(e) {
  return `<span class="status status-${e.status.state}">${STATUS_LABEL[e.status.state]}</span>`;
}

const themeColor = (id) => THEMES.find((t) => t.id === id).color;
const themeLabel = (id) => THEMES.find((t) => t.id === id).label;
const tile = (e) => `<span class="tile" style="--c:${themeColor(e.theme)}" title="${esc(themeLabel(e.theme))}">${icon(e.theme)}</span>`;
const mark = (e) => `<span class="tmark" style="--c:${themeColor(e.theme)}" title="${esc(themeLabel(e.theme))}"></span>`;
const builders = (n) => (n === 1 ? '1 Eintrag baut darauf' : `${n} Einträge bauen darauf`);

const TYPE_PLURAL = { api: 'APIs', 'data-service': 'Datendienste', baustein: 'Bausteine', project: 'Anwendungen', product: 'Produkte' };
const PROP_LABEL = { ki: 'Mit KI-Bezug', code: 'Quellcode offen', live: 'Zuletzt erreichbar', frei: 'Nicht kommerziell' };
const isCode = (url) => /^https:\/\/(github|gitlab)\.com\//.test(url ?? '');
export const propsOf = (e) => [e.ai && 'ki', (e.urls.repo || isCode(e.urls.home)) && 'code', e.status.state === 'live' && 'live', e.commercial === false && 'frei'].filter(Boolean);

// Other words for a filter value. The search field offers the filter when someone types one of them.
const ALIASES = {
  type: { api: ['API', 'Schnittstelle', 'Schnittstellen'], 'data-service': ['Datendienst', 'Datenportal', 'Datenportale'], baustein: ['Baustein', 'Bibliothek', 'Library', 'Paket', 'Open-Source-Projekt'], project: ['Anwendung', 'App', 'Apps', 'Projekt', 'Projekte'], product: ['Produkt'] },
  land: { AT: ['Österreich', 'bundesweit'], Wien: ['Vienna'], Niederösterreich: ['NÖ', 'St. Pölten'], Oberösterreich: ['OÖ', 'Linz'], Steiermark: ['Stmk', 'Graz'], Kärnten: ['Ktn', 'Klagenfurt'], Salzburg: ['Sbg'], Tirol: ['Innsbruck'], Vorarlberg: ['Vbg', 'Bregenz'], Burgenland: ['Bgld', 'Eisenstadt'] },
  auth: { none: ['ohne Key', 'ohne Schlüssel', 'ohne Login', 'ohne Registrierung'], 'api-key': ['API-Key', 'Schlüssel'], registration: ['Registrierung', 'Anmeldung nötig'] },
  level: { gemeinde: ['Gemeinde', 'Gemeinden', 'Städte'], land: ['Land', 'Bundesland', 'Bundesländer'], unternehmen: ['Firmen'], forschung: ['Universität', 'Uni'] },
  prop: { ki: ['KI', 'AI', 'Künstliche Intelligenz'], code: ['Open Source', 'Quellcode', 'GitHub'], live: ['erreichbar'], frei: ['ohne kommerzielle'] },
};

// One tick box per value. Counts are those of the whole catalog; app.js keeps them current.
function facetGroups(items) {
  const values = (get) => {
    const n = {};
    for (const e of items) for (const v of get(e)) n[v] = (n[v] ?? 0) + 1;
    return n;
  };
  const group = (key, title, get, options, extra = {}) => {
    const n = values(get);
    const list = (options ?? Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de')).map(([v]) => [v, v])).filter(([v]) => n[v]);
    const rows = list.map(([value, label, lead = '']) => {
      const names = [...new Set([label, value, ...(ALIASES[key]?.[value] ?? []), ...(extra.names?.(value) ?? [])])];
      return `<li class="opt" data-value="${esc(value)}" data-names="${esc(names.join('|'))}"><label><input type="checkbox">${lead}<span class="ol">${esc(label)}</span></label><button type="button" class="not" aria-pressed="false" aria-label="${esc(label)} ausschließen">ohne</button><span class="on">${n[value]}</span></li>`;
    }).join('');
    const long = list.length > 9;
    return `<details class="facet${extra.two ? ' two' : ''}" data-key="${key}" data-title="${esc(extra.short ?? title)}"${long ? ' data-long' : ''}${extra.closed ? '' : ' open'}>
<summary>${title}<span class="fsel" hidden></span>${icon('winkel')}</summary>
<div class="fbody">${extra.before ?? ''}${list.length > 14 ? `<input class="ffind" type="search" placeholder="${esc(extra.find)}" aria-label="${esc(extra.find)}" autocomplete="off">` : ''}
<ul>${rows}</ul>${long ? '<p class="none" hidden>Nichts davon im aktuellen Ergebnis</p><button type="button" class="all" hidden></button>' : ''}</div>
</details>`;
  };
  const dot = (t) => `<span class="tmark" style="--c:${t.color}"></span>`;
  const names = new Map(items.map((e) => [e.id, e.name]));
  const years = items.map((e) => e.year).filter(Boolean);
  const [from, to] = [Math.min(...years), Math.max(...years)];
  const yearFacet = `<details class="facet" data-key="years" data-title="Jahr" data-from="${from}" data-to="${to}" open>
<summary>Jahr<span class="fsel" hidden></span>${icon('winkel')}</summary>
<div class="fbody years"><div class="bars" aria-hidden="true">${Array.from({ length: to - from + 1 }, (_, i) => `<i data-year="${from + i}"><b></b></i>`).join('')}</div>
<div class="range"><input type="range" id="yfrom" min="${from}" max="${to}" value="${from}" aria-label="Von Jahr"><input type="range" id="yto" min="${from}" max="${to}" value="${to}" aria-label="Bis Jahr"></div>
<p class="ylabels" aria-hidden="true"><span>${from}</span><span>${to}</span></p></div>
</details>`;
  const vienna = project(PLACES.Wien ? [PLACES.Wien.lon, PLACES.Wien.lat] : [16.37, 48.21]);
  // Vienna is too small to hit on a map of this size, so it is drawn as a circle on top.
  const regionMap = `<svg class="landmap" viewBox="-6 -6 ${MAP.width + 12} ${MAP.height + 12}" aria-hidden="true">${Object.entries(GEO).filter(([land]) => land !== 'Wien').map(([land, rings]) => `<path data-land="${esc(land)}" fill-rule="evenodd" d="${rings.map((ring) => `M${ring.map((p) => project(p).map(Math.round).join(' ')).join('L')}Z`).join('')}"><title>${esc(land)}</title></path>`).join('')}<circle data-land="Wien" cx="${vienna[0]}" cy="${vienna[1]}" r="30"><title>Wien</title></circle></svg>`;
  return [
    group('type', 'Art', (e) => [shelfOf(e)], Object.entries(TYPE_PLURAL)),
    group('theme', 'Thema', (e) => [e.theme], THEMES.map((t) => [t.id, t.label, dot(t)]), { names: (id) => [...THEMES.find((t) => t.id === id).label.split(/, | und /), ...THEMES.find((t) => t.id === id).tags] }),
    group('land', 'Region', (e) => [e.land], ['AT', ...Object.keys(GEO)].map((l) => [l, l === 'AT' ? 'Österreichweit' : l]), { before: regionMap, two: true }),
    group('prop', 'Eigenschaften', propsOf, Object.entries(PROP_LABEL)),
    group('source', 'Baut auf', (e) => e.builds_on ?? [], [...items].sort((a, b) => b.used_by.length - a.used_by.length).map((e) => [e.id, names.get(e.id)]), { find: 'Quelle finden' }),
    yearFacet,
    group('auth', 'Zugang', (e) => (e.access.auth === 'unknown' ? [] : [e.access.auth]), [['none', 'Ohne Anmeldung'], ['api-key', 'Mit API-Key'], ['registration', 'Mit Registrierung'], ['oauth', 'OAuth']]),
    group('level', 'Wer es anbietet', (e) => [e.provider.level], Object.entries({ ...LEVEL_LABEL, gemeinde: 'Städte und Gemeinden' }), { short: 'Anbieter', closed: true }),
    group('format', 'Format', (e) => e.access.formats ?? [], null, { find: 'Format finden', closed: true }),
    group('tag', 'Schlagwort', (e) => e.tags, null, { find: 'Schlagwort finden', closed: true }),
  ].join('\n');
}

// Shown under the search field while nothing is chosen. Each one is simply a set of filters.
function presets(items) {
  const newest = Math.max(...items.map((e) => e.year ?? 0));
  const n = (f) => items.filter(f).length;
  return [
    ['APIs und Daten', 'art=api,data-service', n(isSource)],
    ['Bausteine', 'art=baustein', n((e) => e.reuse)],
    ['Anwendungen', 'art=project', n((e) => shelfOf(e) === 'project')],
    ['APIs ohne Anmeldung', 'art=api&zugang=none', n((e) => e.type === 'api' && e.access.auth === 'none')],
    ['Mit KI-Bezug', 'ki=1', n((e) => e.ai)],
    [`Neu ${newest}`, `jahr=${newest}`, n((e) => e.year === newest)],
    ['Mobilität', 'thema=mobilitaet', n((e) => e.theme === 'mobilitaet')],
  ].filter(([, , count]) => count).map(([label, query, count]) => `<a class="pill" href="?${esc(query)}#katalog">${esc(label)} <span>${num(count)}</span></a>`).join('');
}

function indexPage(all, resourceCount) {
  // Applications come last: whoever opens the catalog wants to build something first of all.
  const items = [...all.filter((e) => shelfOf(e) !== 'project'), ...all.filter((e) => shelfOf(e) === 'project')];
  const rows = items.map((e) => `
    <li class="row" data-id="${e.id}" data-type="${shelfOf(e)}" data-theme="${e.theme}" data-level="${e.provider.level}" data-land="${esc(e.land)}" data-region="${esc(e.region === 'AT' ? '' : e.region ?? '')}" data-tags="${esc(e.tags.join(','))}" data-formats="${esc((e.access.formats ?? []).join(','))}" data-auth="${e.access.auth}" data-sources="${(e.builds_on ?? []).join(',')}" data-props="${propsOf(e).join(',')}" data-score="${e.score}" data-year="${e.year ?? ''}" data-used="${e.used_by.length}">
      ${tile(e)}
      <div class="main">
        <h3><a class="name" href="e/${e.id}/">${esc(e.name)}</a>${e.ai ? '<span class="badge">KI</span>' : ''}${e.commercial ? '<span class="badge">kommerziell</span>' : ''}</h3>
        <p class="summary">${esc(e.summary)}</p>
        ${e.reuse?.kind === 'package' ? `<p class="cmd"><code>${esc(e.reuse.command)}</code></p>` : ''}
        <p class="meta"><span>${TYPE_LABEL[shelfOf(e)]}</span><span class="prov">${esc(e.provider.name)}</span>${e.year ? `<span>seit ${e.year}</span>` : ''}${e.status.state === 'live' ? '' : statusBadge(e)}${e.tags.slice(0, 3).map((t) => `<a class="tag" href="?tag=${encodeURIComponent(t)}#katalog" data-tag="${esc(t)}">${esc(t)}</a>`).join('')}</p>
      </div>
      ${e.used_by.length ? `<p class="use"><b>${num(e.used_by.length)}</b> ${e.used_by.length === 1 ? 'baut darauf' : 'bauen darauf'}</p>` : ''}
    </li>`).join('');
  const publishers = readJson(join(CATALOG, 'publishers.json'), []).filter((p) => p.level === 'gemeinde' && p.lon).length;
  return page({
    title: `${config.title}: APIs, Daten und Projekte aus Österreich`,
    description: 'Offener, automatisch gepflegter Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Für Menschen durchsuchbar, für Agenten per JSON und MCP abrufbar.',
    root: '',
    active: 'katalog',
    bodyClass: 'home',
    head: '<noscript><style>.facets,.finder,.toolbar .fld{display:none!important}.catalog{display:block}</style></noscript>\n',
    body: `<main id="inhalt">
<section class="hero">
  <div class="heroin">
    <div class="herotext">
      <h1>Womit man in Österreich bauen kann</h1>
      <p class="lede">Öffentliche APIs, offene Daten und die Projekte, die daraus entstehen. Täglich automatisch geprüft.</p>
      ${finder({ icon }, '', 'Deine Gemeinde')}
      <p class="figures"><a href="#katalog"><b>${num(items.length)}</b> Einträge</a><a href="entwickler/#api"><b>${num(resourceCount)}</b> Endpunkte, Ebenen und Datensätze</a><a href="atlas/"><b>${num(publishers)}</b> Gemeinden mit offenen Daten</a></p>
      <p class="newhere">Neu bei KI-Agenten? <a href="einstieg/">Hier anfangen</a></p>
    </div>
    <a class="heromap" href="atlas/" aria-label="Karte öffnen: jede Gemeinde mit offenen Daten als Lichtpunkt">
      <canvas id="lights" width="${MAP.width}" height="${MAP.height}"></canvas>
      <span class="heromapcta">Karte öffnen</span>
    </a>
  </div>
</section>
<div class="finder" id="finder">
  <div class="finderin">
    <div class="findrow">
      <label class="find">${icon('suche')}<span class="sr">Katalog durchsuchen</span><input id="q" type="search" placeholder="z. B. Mobilität API Wien" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" data-search><kbd aria-hidden="true">/</kbd></label>
      <button type="button" class="btn fopen" id="fopen" aria-haspopup="dialog">${icon('filter')}<span>Filter</span><b id="fnum" hidden></b></button>
    </div>
    <div class="strip" id="strip" role="group" aria-label="Filter">
      <div class="presets" id="presets">${presets(items)}</div>
      <div class="live" id="live"></div>
    </div>
  </div>
</div>
<section class="catalog" id="katalog" aria-label="Katalog">
  <dialog class="facets" id="facets" aria-label="Filter">
    <div class="fhead"><h2>Filter</h2><button type="button" class="link" data-reset hidden>Zurücksetzen</button><button type="button" class="iconbtn" id="fclose" aria-label="Schließen">${icon('zu')}</button></div>
    <div class="fscroll">
${facetGroups(items)}
    </div>
    <div class="ffoot"><button type="button" class="btn primary" id="fdone">${num(items.length)} Einträge zeigen</button></div>
  </dialog>
  <div class="results">
    <div class="toolbar">
      <h2 class="count" id="count" aria-live="polite">${num(items.length)} Einträge</h2>
      <p class="views">Siehe auch ${VIEWS.map(([, label, href]) => `<a href="${href}">${label}</a>`).join(' ')}</p>
      <label class="fld"><span>Reihung</span><select id="sort"><option value="">Empfohlen</option><option value="nutzung">Meistgenutzt</option><option value="neu">Neueste</option><option value="name">Name</option></select></label>
      <a class="how" href="ueber/#reihung">So wird gereiht</a>
    </div>
    <p class="notice" id="notice" hidden></p>
    <div class="orthits" id="orte" hidden></div>
    <ol class="list" id="list">${rows}
    </ol>
    <p class="more"><button type="button" class="btn" id="more" hidden>Mehr anzeigen</button></p>
    <div class="empty" id="empty" hidden>
      <h3>Dazu gibt es keinen Eintrag</h3>
      <div id="relax"></div>
      <p>Fehlt etwas? <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a></p>
    </div>
  </div>
</section>
</main>
<script src="${asset('', 'hero.js')}" defer></script>
<script src="${asset('', 'app.js')}" type="module"></script>
<script src="${asset('', 'ort.js')}" type="module"></script>`,
  });
}

const EVIDENCE_LABEL = {
  official: ['Der Anbieter beschreibt sie selbst', 'Beschreibung des Anbieters'],
  'open-data': ['Sie ist als offener Datensatz gemeldet', 'Eintrag im Datenkatalog'],
  code: ['Öffentlicher Code verwendet sie', 'Code ansehen'],
  response: ['Sie antwortet auf unseren Testaufruf', 'Antwort ansehen'],
};

// Plain addresses in a note become links; those with {placeholders} stay text.
const linked = (text) => esc(text).replace(/https:\/\/[^\s{}]+[^\s{}.,](?![^\s]*\{)/g, (url) => `<a href="${url}" rel="noopener">${url}</a>`);

// How to call the API: address, example, a real answer, documentation and how the catalog knows about it.
function apiSection(e) {
  const { endpoint, test, note, docs_note: docsNote, evidence } = e.api;
  const link = (url, label) => `<a href="${esc(url)}" rel="noopener">${label}</a>`;
  const docs = [e.urls.docs && link(e.urls.docs, 'Dokumentation'), e.urls.spec && link(e.urls.spec, 'Spezifikation')].filter(Boolean).join(', ');
  const [why, whyLink] = EVIDENCE_LABEL[evidence.kind];
  const source = evidence.url ?? (evidence.kind === 'response' ? test : null);
  const row = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const day = (iso) => new Date(iso).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' });
  return `<section class="call" id="aufruf"><h2>So rufst du die API auf</h2>
<dl class="facts plain">
${row('Adresse', endpoint && `<code>${esc(endpoint)}</code>`)}
${row('Zugang', AUTH_LABEL[e.access.auth])}
${row('Doku', [docs, linked(docsNote ?? '')].filter(Boolean).join('. '))}
${row('Beleg', `${why}${source ? `: ${link(source, whyLink)}` : ''}`)}
</dl>
${note ? `<p>${linked(note)}</p>` : ''}
${e.example ? codeBox('Beispielaufruf', e.example) : ''}
${e.sample ? `${codeBox(`Echte Antwort${e.sample.cut ? ' (Anfang)' : ''}`, `${e.sample.text}${e.sample.cut ? '\n…' : ''}`, 'answer')}
<p class="stamp">${e.sample.format}, abgerufen am ${day(e.sample.fetched)}. ${link(e.sample.url, 'Ganze Antwort ansehen')}</p>` : ''}
</section>`;
}

// Tested calls with their parameters and the traps, from catalog/recipes/.
function recipesSection(e) {
  if (!e.calls?.length) return '';
  const day = (iso) => new Date(iso).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' });
  const list = (rows) => `<dl class="facts plain fields">${rows.map(([k, v]) => `<div><dt><code>${esc(k)}</code></dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
  const tested = (c) => (c.works === undefined ? '' : `<p class="stamp">${c.works ? `Funktioniert, zuletzt getestet am ${day(c.tested)}.` : `Beim letzten Test am ${day(c.tested)} fehlgeschlagen: ${esc(c.problem)}.`}</p>`);
  return `<section class="call" id="abfragen"><h2>Fertige Abfragen</h2>
${e.calls.map((c) => {
    const params = Object.entries(c.params ?? {}).map(([k, p]) => [k, `${p.hint}${p.values ? ` Möglich: ${p.values.join(', ')}.` : ''}`]);
    return `<h3>${esc(c.name)}</h3>
${codeBox('Aufruf', c.method === 'POST' ? `curl -X POST -H "content-type: application/json" "${c.example_url}" -d '${c.example_body}'` : `curl "${c.example_url}"`)}
${params.length ? `<h4>Angaben</h4>${list(params)}` : ''}
<h4>Antwort</h4>${list(Object.entries(c.returns))}
${tested(c)}`;
  }).join('\n')}
${e.pitfalls.length ? `<h3>Worauf man achten muss</h3><ul>${e.pitfalls.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
<p><a href="anleitung.md">Anleitung als Markdown</a>, zum Beispiel für einen KI-Agenten</p>
</section>`;
}

// What an entry builds on (left) and what builds on it (right), joined by lines in the colour of the source.
const ROW = 3.75;
function relations(e, byId) {
  const sorted = (ids) => [...ids].map((id) => byId.get(id)).sort((a, b) => b.score - a.score);
  const from = sorted(e.builds_on ?? []), to = sorted(e.used_by);
  if (!from.length && !to.length) return '';
  const shown = to.length > 6 ? to.slice(0, 5) : to, more = to.length - shown.length;
  const node = (o) => `<li><a href="../${o.id}/">${mark(o)}<b>${esc(o.name)}</b><span>${TYPE_LABEL[shelfOf(o)]}</span></a></li>`;
  const height = Math.max(from.length, shown.length + (more ? 1 : 0)) * ROW, mid = height / 2;
  const lines = (list, count, flip) => `<svg class="rlines" viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true">${Array.from({ length: count }, (_, i) => {
    const y = mid + (i - (count - 1) / 2) * ROW, [a, b] = flip ? [mid, y] : [y, mid];
    return `<path style="--c:${themeColor((flip ? e : list[i]).theme)}" d="M0 ${a}C50 ${a} 50 ${b} 100 ${b}"/>`;
  }).join('')}</svg>`;
  const title = from.length && to.length ? 'Worauf es aufbaut und was daraus entstand' : to.length ? builders(to.length) : 'Baut auf';
  return `<section class="rels"${to.length ? ' id="nutzer"' : ''}><h2>${title}</h2>
<div class="rel" style="--h:${height}rem">
${from.length ? `<ul class="rfrom" aria-label="Baut auf">${from.map(node).join('')}</ul>${lines(from, from.length, false)}` : ''}
<p class="rself">${tile(e)}<b>${esc(e.name)}</b></p>
${to.length ? `${lines(to, shown.length + (more ? 1 : 0), true)}<ul class="rto" aria-label="${builders(to.length)}">${shown.map(node).join('')}${more ? `<li class="rmore"><a href="../../?quelle=${e.id}#katalog">${num(more)} weitere im Katalog</a></li>` : ''}</ul>` : ''}
</div>
<p class="allin"><a href="../../atlas/?e=${e.id}&amp;focus=1">Verknüpfungen auf der Karte ansehen</a></p>
</section>`;
}

const blockHelp = { esc, codeBox, dateDe: (d) => dateDe(d) };

function entryPage(e, byId, items, changeLog, town, pageOf) {
  const card = (id) => {
    const o = byId.get(id);
    return `<li><a href="../${id}/">${mark(o)}<b>${esc(o.name)}</b><span>${TYPE_LABEL[shelfOf(o)]}, ${esc(o.provider.name)}</span></a></li>`;
  };
  const fact = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const links = (e.type === 'api'
    ? [['API-Doku', e.urls.docs], ['Spezifikation', e.urls.spec], ['API testen', e.api?.test], ['Website', e.urls.home], ['Quellcode', e.urls.repo]]
    : [['Website', e.urls.home], ['Dokumentation', e.urls.docs], ['Spezifikation', e.urls.spec], ['Quellcode', e.urls.repo]])
    .filter(([, url]) => url)
    .map(([label, url]) => [label, url, ' rel="noopener"']);
  if (town) links.push([`Alles über ${esc(town.name)}`, `../../ort/${town.slug}/`]);
  const checked = e.status.checked ? `, geprüft am ${new Date(e.status.checked).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })}` : '';
  const related = new Set([e.id, ...(e.builds_on ?? []), ...e.used_by]);
  const base = e.builds_on?.[0];
  const filtered = (param, value, label) => `<a href="../../?${param}=${encodeURIComponent(value)}#katalog">${esc(label)}</a>`;
  const similar = items.filter((o) => !related.has(o.id) && o.theme === e.theme && shelfOf(o) === shelfOf(e))
    .sort((a, b) => (b.builds_on?.[0] === base && base ? 1 : 0) - (a.builds_on?.[0] === base && base ? 1 : 0) || b.score - a.score).slice(0, 4);
  const LEVEL_ONE = { eu: 'EU', bund: 'Bund', land: 'Land', gemeinde: 'Stadt oder Gemeinde', forschung: 'Forschung', community: 'Community', unternehmen: 'Unternehmen' };
  return page({
    title: `${e.name} | ${config.title}`,
    description: e.summary,
    root: '../../',
    head: watchedFor(e, byId).length ? `<link rel="alternate" type="application/atom+xml" href="../../feeds/${e.id}.xml" title="Änderungen an den Quellen von ${esc(e.name)}">\n` : '',
    body: `${sub({
      root: '../../',
      cls: 'detail',
      view: viewOf(e),
      crumbs: `<a href="../../#katalog">Katalog</a> ${filtered('thema', e.theme, themeLabel(e.theme))}`,
      tile: tile(e),
      title: esc(e.name),
      lede: esc(e.summary),
      links: LINKS(links),
      body: `<aside class="dside" aria-label="Eckdaten">
<dl class="facts">
  ${fact('Status', `${statusBadge(e)}${checked}${e.status.moved_to ? `. <a href="${esc(e.status.moved_to)}" rel="noopener nofollow">Ziel der Weiterleitung</a>` : ''}${e.hand_checked && e.status.state === 'blocked' ? `. Unser Prüfrechner bekommt keine Verbindung, von Österreich aus hat die Adresse am ${dateDe(e.hand_checked)} geantwortet` : ''}`)}
  ${fact('Anbieter', esc(e.provider.name))}
  ${fact('Ebene', filtered('ebene', e.provider.level, LEVEL_ONE[e.provider.level]))}
  ${fact('Art', filtered('art', shelfOf(e), TYPE_LABEL[shelfOf(e)]) + (e.commercial ? ', kommerzielles Angebot' : '') + (e.ai ? ', mit KI-Bezug' : ''))}
  ${fact('Zugang', e.access.auth === 'unknown' ? '' : filtered('zugang', e.access.auth, AUTH_LABEL[e.access.auth]))}
  ${fact('Lizenz', esc(e.access.license ?? e.metrics?.license ?? (isSource(e) ? 'keine gefunden, vor der Nutzung beim Anbieter fragen' : '')))}
  ${fact('OpenStreetMap', e.osm ? `${OSM_LABEL[e.osm.state]}${['yes', 'partial'].includes(e.osm.state) ? ` (<a href="${esc(e.osm.proof)}" rel="noopener">Beleg</a>)` : ''}. ${e.osm.note ? `${esc(e.osm.note)} ` : ''}${e.osm.list_changed ? 'Die Liste im OSM-Wiki hat sich seither geändert. ' : ''}<a class="why" href="../../ueber/#osm">Was das heißt</a>` : '')}
  ${fact('Formate', (e.access.formats ?? []).map((f) => filtered('format', f, f)).join(', '))}
  ${fact('Region', e.region ? filtered('region', e.land, e.region === 'AT' ? 'Österreichweit' : e.region) : '')}
  ${fact('Seit', e.year ?? '')}
  ${fact('GitHub', e.metrics ? `${num(e.metrics.stars)} Sterne` : '')}
  ${fact('Inhalte', e.resources.length ? `<a href="#inhalte">${kindSummary(e.resources)}</a>` : '')}
  ${fact('Reihung', `${e.score} von 100 <a class="why" href="../../ueber/#reihung">Wie das entsteht</a>`)}
  ${fact('Schlagwörter', e.tags.map((t) => filtered('tag', t, t)).join(', '))}
</dl>
</aside>
${e.api ? apiSection(e) : ''}
<div class="dmain">
${useSection(e, blockHelp)}
${!e.api && e.example ? codeBox('Beispielaufruf', e.example) : ''}
${recipesSection(e)}
${blocksFor(e, byId, blockHelp)}
${relations(e, byId)}
${resourcesSection(e, pageOf)}
${changesSection(e, byId, changeLog.events)}
${similar.length ? `<h2>Ähnliche Einträge</h2><ul class="cards">${similar.map((o) => card(o.id)).join('')}</ul>` : ''}
${badgeSection(e, byId)}
<p class="note">${e.provenance.generated === 'llm' ? 'Diese Beschreibung wurde automatisch erstellt. ' : ''}${e.provenance.source === 'datagvat' ? 'Beschreibung übernommen aus der Meldung auf data.gv.at. ' : ''}Aufgenommen am ${new Date(e.provenance.added).toLocaleDateString('de-AT')}.
<a href="../../api/v1/entries/${e.id}.json">Eintrag als JSON</a> <a href="${esc(config.repo)}/issues/new">Fehler melden</a></p>
</div>`,
    })}
${e.resources.length ? `<script src="${asset('../../', 'detail.js')}" type="module"></script>` : ''}`,
  });
}

// The index of all datasets: what is in it and how to ask it. The queries run as they are in DuckDB.
export function datasetIndexSection(snapshots) {
  const [{ date, rows, bytes, dead, art, url: newest }, before] = snapshots;
  const url = `${SITE_URL}/api/v1/datensaetze.parquet`;
  const kinds = [
    ['budget', 'Gemeindebudgets', 'Rechnungsabschlüsse und Voranschläge'],
    ['dokument', 'Dokumente', 'Nur Dokumente oder Bilder, darunter Verträge und Gutachten, die Behörden veröffentlichen müssen'],
    ['daten', 'Daten', 'Mindestens eine Datei oder ein Dienst zum Auswerten'],
    ['unklar', 'Unklar', 'Es fehlt die Angabe, was hinter dem Link steckt'],
    ['ohne_link', 'Ohne Link', 'Kein brauchbarer Link'],
  ];
  return section('datensaetze', 'Alle Datensätze auf data.gv.at', `<p>Eine Datei mit allen ${num(rows)} Datensätzen, eine Zeile je Datensatz: <a href="${esc(newest)}"><code>datensaetze.parquet</code></a>, ${num(Math.round(bytes / 1e5) / 10)} MB, Stand ${new Date(date).toLocaleDateString('de-AT')}. <a href="https://duckdb.org" rel="noopener">DuckDB</a> und pandas lesen sie direkt von der Adresse, für Polars lädst du sie vorher herunter.</p>
<p>Die Datei sagt, was es gibt und wo es liegt. Die Daten selbst enthält sie nicht. Das steckt hinter den Zeilen:</p>
${shares(kinds.filter(([k]) => art[k]).map(([k, label, text]) => [art[k], label, text]), rows, 'wide')}
<p>Bei ${num(dead)} Zeilen gibt es die Server hinter den Links nicht mehr.</p>
<p>Diese Abfrage sucht Baumkataster und nimmt die Einwohnerzahl aus der Liste der Gemeinden dazu. Beide Dateien haben die Spalte <code>gkz</code>.</p>
${codeBox('SQL für DuckDB', `SELECT gemeinde, einwohner, titel, links
FROM '${url}'
JOIN '${SITE_URL}/api/v1/orte.csv' USING (gkz)
WHERE titel ILIKE '%baumkataster%' AND art = 'daten' AND NOT links_tot
ORDER BY einwohner DESC;`)}
<p>Jede Woche kommt eine Datei dazu, die alten bleiben. Unter der Adresse in der Abfrage liegt immer die neueste, alle früheren nennt <a href="../api/v1/datensaetze.json"><code>datensaetze.json</code></a>.${before ? ' So siehst du, was seit der vorigen dazugekommen ist:' : ''}</p>
${before ? codeBox('SQL für DuckDB', `SELECT herausgeber, titel, links
FROM '${newest}'
ANTI JOIN '${before.url}' USING (id);`) : ''}
<dl class="paths">${COLUMNS.map(([name, , what]) => `<div><dt><code>${name}</code></dt><dd>${esc(what)}</dd></div>`).join('')}</dl>
<p>Die Angaben stammen von data.gv.at. Wie du die Daten selbst verwenden darfst, sagt die Spalte <code>lizenz</code>.</p>`);
}

function developersPage(items, resourceCount, snapshots, datasets) {
  const sample = items.find((e) => e.id === 'wiener-linien-echtzeit') ?? items[0];
  // Long addresses may break after a slash, never inside a word.
  const row = (path, what) => `<div><dt><a href="../${path}"><code>/${path.replaceAll('/', '/<wbr>')}</code></a></dt><dd>${what}</dd></div>`;
  const key = slugify(config.title);
  return page({
    title: `Für Entwickler | ${config.title}`,
    description: 'Der ganze Katalog als JSON, als llms.txt und als MCP-Server. Ohne Anmeldung, ohne Schlüssel.',
    root: '../',
    active: 'entwickler',
    body: sub({
      root: '../',
      title: 'Für Entwickler und Agenten',
      lede: 'Alles, was diese Seite zeigt, gibt es auch maschinenlesbar. Ohne Anmeldung, ohne Schlüssel, einmal täglich neu gebaut.',
      body: `${section('start', 'Gleich ausprobieren', `<p>Dieser Aufruf listet die Namen aller APIs im Katalog.</p>
${codeBox('Shell', `curl -s ${SITE_URL}/api/v1/catalog.json \\\n  | jq '.entries[] | select(.type == "api") | .name'`)}`)}
${section('mcp', 'MCP-Server', `<p>Damit durchsucht ein KI-Assistent den Katalog selbst, in ganzen Fragen auf Deutsch oder Englisch: <code>search_catalog</code>, <code>search_resources</code>, <code>get_entry</code> und <code>list_related</code>.</p>${datasets ? `
<p><code>search_resources</code> durchsucht neben den Quellen des Katalogs auch ${num(datasets)} einzelne Datensätze von data.gv.at und nennt zu jedem Link, Lizenz und Datum. Jahrgänge desselben Datensatzes sind zusammengefasst.</p>` : ''}
<p>Passt nichts gut, steht in der Antwort <code>"match": "weak"</code>, dazu die Wörter, die nirgends vorkommen.</p>
<p>Einige Quellen fragt der Server auch gleich selbst ab und antwortet mit Live-Daten:</p>
<dl class="paths">${Object.entries(LIVE_FOR).map(([id, tools]) => `<div><dt>${tools.map((t) => `<code>${t}</code>`).join('<br>')}</dt><dd><a href="../e/${id}/">${esc(items.find((e) => e.id === id)?.name ?? id)}</a></dd></div>`).join('')}</dl>
${MCP_URL ? `${codeBox('Claude Code', `claude mcp add --transport http ${key} ${MCP_URL}`)}
${codeBox('Konfiguration als JSON', JSON.stringify({ mcpServers: { [key]: { type: 'http', url: MCP_URL } } }, null, 2))}` : `<p>Der Server liegt im <a href="${esc(config.repo)}/tree/main/mcp">Repository</a> und lässt sich selbst betreiben.</p>`}`)}
${MCP_URL ? section('suche', 'Suche ohne MCP', `<p>Dieselbe Suche als einfacher Aufruf. Neben <code>q</code> gibt es <code>type</code>, <code>auth</code> und <code>limit</code>. Passende Datensätze von data.gv.at stehen in <code>matching_datasets</code>.</p>
${codeBox('Shell', `curl -s "${new URL('/api/v1/search', MCP_URL)}?q=Wettervorhersage+Graz&auth=none"`)}`) : ''}
${MCP_URL ? section('orte', 'Orte zu Schlüsseln', `<p>Jede Quelle benennt Orte anders. Dieser Aufruf nimmt den Namen einer Gemeinde oder eines Wiener Bezirks und liefert Gemeindekennziffer, Koordinaten in beiden Reihenfolgen, Ausschnitt, Einwohnerzahl und die nächsten Wetterstationen. Für Agenten gibt es dasselbe als <code>resolve_place</code>.</p>
${codeBox('Shell', `curl -s "${new URL('/api/v1/ort', MCP_URL)}?q=Graz"`)}
<p>Passen mehrere Orte, steht <code>unique</code> auf <code>false</code>. Das Bundesland dahinter macht es eindeutig, etwa „Krumbach Vorarlberg“. Postleitzahlen und Ortsteile kennt die Abfrage nicht. Wie man damit Quellen verbindet, zeigt ein <a href="../beispiele/">Beispiel</a>.</p>`) : ''}
${section('rueckmeldung', 'Rückmeldungen von Agenten', `<p>Mit <code>report_problem</code> meldet ein Agent, dass bei einem Eintrag etwas nicht stimmt, mit <code>suggest_entry</code> schlägt er eine fehlende Adresse vor. Beides ändert den Katalog nicht direkt: Vorschläge durchlaufen dieselbe Prüfung wie alle anderen.</p>
<p>Gespeichert wird höchstens 30 Tage lang und ohne Angaben zum Absender: der gemeldete Eintrag mit Art des Problems und Tag, die vorgeschlagene Adresse mit Tag. Beides ist unter <code>/api/v1/feedback</code> öffentlich. Findet eine Suche gar nichts, werden ihre einzelnen Wörter gezählt, nie die ganze Frage. Diese Wörter werden nicht veröffentlicht. Damit niemand den Speicher füllt, zählt der Server Meldungen je IP-Adresse und Tag, aber nur im Arbeitsspeicher.</p>`)}
${section('api', 'JSON-API', `<dl class="paths">
${row('api/v1/catalog.json', `Alle ${num(items.length)} Einträge mit Beschreibung, Adressen, Zugang, Status, Reihung und Verknüpfungen (<code>builds_on</code>, <code>used_by</code>)`)}
${row(`api/v1/entries/${sample.id}.json`, 'Ein einzelner Eintrag samt seiner Inhalte im Feld <code>resources</code> und fertiger Abfragen im Feld <code>calls</code>, falls es welche gibt. Die Kennung steht in der Adresse jeder Eintragsseite')}
${row('e/geosphere-data-hub/anleitung.md', `Kurzanleitung als Markdown: getestete Abfragen, Parameter, Fallen und Lizenz. Gibt es für ${num(items.filter((e) => e.calls).length)} Quellen, auf deren Seite sie verlinkt ist`)}
${row('api/v1/resources.json', `Alle ${num(resourceCount)} Endpunkte, Kartenebenen und Datensätze der Quellen als kompakte Liste`)}
${row('api/v1/orte.csv', 'Alle Gemeinden und Wiener Bezirke mit Kennziffer, Einwohnerzahl, Koordinaten und nächster Wetterstation, für Tabellenprogramme')}
${row('api/v1/orte.json', 'Dasselbe als JSON, dazu Ausschnitte und die Listen der Stationen')}
${row('api/v1/orte/41605.json', 'Alles zu einer Gemeinde: fertige Abrufe, Fragen, eigene Datensätze. Die Zahl ist die Kennziffer')}
${row('api/v1/atlas.json', 'Die Daten hinter der Karte: Einträge, Themen, Gemeinden mit Koordinaten und Datensatzzahl')}
${row('api/v1/schema.json', 'JSON Schema eines Eintrags')}
${row('api/v1/changes.json', 'Was die beobachteten Quellen neu anbieten oder nicht mehr anbieten, neueste zuerst')}
${row('api/v1/lebensdauer.json', 'Wie viele der auf data.gv.at gemeldeten Anwendungen noch antworten, nach Meldejahr und Quelle')}
${row('api/v1/tote-links.json', 'Welche Datensätze auf data.gv.at auf Server zeigen, die es nicht gibt, und was die Stichprobe bei den übrigen fand')}
</dl>
<p>Die Adressen unter <code>/api/v1/</code> bleiben stabil. Neue Felder können dazukommen, bestehende werden nicht umbenannt.</p>`)}
${snapshots.length ? datasetIndexSection(snapshots) : ''}
${section('llms', 'llms.txt', `<p>Unter <a href="../llms.txt"><code>/llms.txt</code></a> steht der Katalog als Textdatei: zuerst, wie man sucht, dann je API und Datendienst eine Zeile. Mit allen Projekten: <a href="../llms-full.txt"><code>/llms-full.txt</code></a>. Gedacht für Sprachmodelle, die sich schnell einen Überblick holen.</p>`)}
${section('feeds', 'Feeds und Abzeichen', `<p>Unter <a href="../aenderungen.xml"><code>/aenderungen.xml</code></a> stehen alle <a href="../aenderungen/">Änderungen an den Quellen</a> als Atom-Feed. Jeder Eintrag, der selbst beobachtet wird oder auf einer beobachteten Quelle aufbaut, hat einen eigenen Feed unter <code>/feeds/&lt;kennung&gt;.xml</code>. Wer ein Projekt betreibt, abonniert also am besten den Feed des eigenen Eintrags.</p>
<p>Quellen, auf denen Projekte aufbauen, haben ein Abzeichen unter <code>/badge/&lt;kennung&gt;.svg</code>, das die Zahl dieser Projekte zeigt. Den fertigen Code zum Einbinden gibt es auf der jeweiligen Eintragsseite.</p>`)}
${section('daten', 'Die Rohdaten', `<p>Quelle der Wahrheit ist das <a href="${esc(config.repo)}">Git-Repository</a>: eine YAML-Datei je Eintrag unter <code>catalog/entries/</code>, dazu Prüfstatus, GitHub-Kennzahlen und die ausgelesenen Inhalte der Quellen. Jede Änderung ist dort nachvollziehbar.</p>
<p>Die beschriebenen APIs und Datensätze selbst gehören ihren Anbietern und stehen unter deren Lizenzen. Die Lizenz steht, wo bekannt, beim Eintrag. Die eigenen Texte und Auswertungen des Katalogs darfst du unter <a href="https://creativecommons.org/licenses/by/4.0/deed.de" rel="noopener">CC BY 4.0</a> verwenden, mit „Agent Hub Austria, agenthub.at“ als Quelle.</p>`)}`,
    }),
  });
}

// A share per row: number, bar, name and what it means. The number stands beside the bar, colour carries nothing alone.
const shares = (rows, total, cls = '') => `<ul class="shares${cls && ` ${cls}`}">${rows.map(([n, label, text]) => `<li><b>${num(n)}</b><span class="sbar" aria-hidden="true"><i style="--w:${(100 * n) / total}%"></i></span><p><strong>${label}.</strong> ${text}</p></li>`).join('')}</ul>`;

// Which sources may go into OpenStreetMap, with the evidence for each.
function osmSection(items) {
  const listed = items.filter((e) => e.osm), of = (state) => listed.filter((e) => e.osm.state === state).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  if (!listed.length) return '';
  const link = (e) => `<a href="../e/${e.id}/">${esc(e.name)}</a>`;
  const { reviewed, source, list_changed: changed } = listed[0].osm;
  return section('osm', 'Daten für OpenStreetMap', `<p>Die meisten offenen Daten in Österreich stehen unter CC BY. Für eigene Anwendungen genügt das. Wer sie in OpenStreetMap übernehmen will, braucht zusätzlich die <a href="https://blog.openstreetmap.org/2017/03/17/use-of-cc-by-data/" rel="noopener">Zustimmung des Anbieters</a>, weil OpenStreetMap eine andere Lizenz verwendet.</p>
<h3>Freigegeben</h3>
<ul>${[...of('yes'), ...of('partial')].map((e) => `<li>${link(e)}. ${esc(e.osm.note)} <a href="${esc(e.osm.proof)}" rel="noopener">Beleg</a></li>`).join('')}</ul>
<h3>Unklar</h3>
<ul>${of('unclear').map((e) => `<li>${link(e)}. ${esc(e.osm.note)}</li>`).join('')}</ul>
<h3>Keine Freigabe bekannt</h3>
<p>${of('no').map(link).join(', ')}</p>
<p>Grundlage sind die <a href="${esc(source)}" rel="noopener">Liste im OSM-Wiki</a> und die dort verlinkten Schreiben, gelesen am ${dateDe(reviewed)}. ${changed ? `<strong>Die Liste wurde seither geändert (bemerkt am ${dateDe(changed)}), die Angaben hier können überholt sein.</strong>` : 'Ob sich die Liste ändert, wird täglich geprüft.'} Steht bei einem Eintrag nichts, wurde er nicht beurteilt. Das ist keine Rechtsauskunft, und auch bei einer Freigabe gelten die <a href="https://wiki.openstreetmap.org/wiki/Import/Guidelines" rel="noopener">Import-Regeln</a> von OpenStreetMap.</p>`);
}

function aboutPage(items) {
  const n = (f) => items.filter(f).length;
  const from = (source) => n((e) => e.provenance.source === source);
  const state = (id) => n((e) => e.status.state === id);
  const checks = [
    ['live', 'Erreichbar', 'Die Seite antwortet und zeigt keine Fehlerseite.'],
    ['blocked', 'Nicht prüfbar', 'Die Seite weist automatische Abrufe ab, meist durch einen Bot-Schutz. Ob sie für Menschen funktioniert, weiß der Katalog dann nicht.'],
    ['degraded', 'Seite nicht gefunden', 'Die Adresse meldet, dass es die Seite nicht mehr gibt. Nach 7 Tagen wird der Eintrag archiviert.'],
    ['down', 'Nicht erreichbar', 'Der Server antwortet nicht. Nach 30 Tagen wird der Eintrag archiviert.'],
    ['moved', 'Führt woandershin', 'Die Adresse leitet auf eine Seite weiter, die weder den Namen noch die alte Adresse nennt. Das Projekt kann umbenannt oder eingestellt sein.'],
    ['unverified', 'Noch ungeprüft', 'Neu aufgenommen, die erste Prüfung steht noch aus.'],
  ].map(([id, label, text]) => [state(id), label, text]).filter(([count], i) => count || i < 4);
  return page({
    title: `Über | ${config.title}`,
    description: 'Was der Agent Hub Austria ist, wie Einträge hineinkommen, wie geprüft und wie gereiht wird.',
    root: '../',
    active: 'ueber',
    body: sub({
      root: '../',
      title: 'Was das hier ist',
      lede: 'Ein offener Katalog dafür, womit man in Österreich Software bauen kann: öffentliche APIs und Daten von Bund, Ländern und Gemeinden, und die Projekte, die daraus entstanden sind.',
      body: `${section('wozu', 'Wozu es gut ist', `<p>Zwei Dinge soll der Katalog leisten. Zeigen, was es gibt, damit niemand eine Schnittstelle zum dritten Mal sucht. Und zeigen, was andere schon daraus gebaut haben, damit man darauf aufsetzen kann, statt von vorn zu beginnen.</p>
<p>Er ist ein privates Hobbyprojekt ohne kommerzielles Interesse und pflegt sich weitgehend selbst.</p>`)}
${section('quellen', 'Woher die Einträge kommen', `${shares([
    [from('datagvat'), 'Anwendungen von data.gv.at', 'Dort melden Entwickler, was sie aus offenen Daten gebaut haben. Übernommen wird nur, was eine eigene, erreichbare Adresse hat.'],
    [from('seed'), 'Quellen von Hand angelegt', 'Die APIs und Datenportale von Bund, Ländern und Städten, jeweils mit geprüfter Adresse.'],
    [from('github'), 'Projekte von GitHub', 'Eine tägliche Suche findet Repositories mit Österreich-Bezug. Aufgenommen wird ein Fund erst, wenn der Bezug wörtlich in seiner eigenen Beschreibung steht.'],
    [from('submission'), 'Vorschläge', `Jede und jeder kann einen <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a>. Es genügt eine Adresse.`],
  ], items.length)}
<p>Was die Quellen im Einzelnen anbieten, liest der Katalog aus deren Selbstbeschreibung: OpenAPI-Dokumente, die Verzeichnisse von Geodiensten und die Datensatzlisten von data.gv.at. So werden auch einzelne Endpunkte, Kartenebenen und Datensätze durchsuchbar.</p>`)}
${section('pruefung', 'Wie geprüft wird', `<p>Einmal täglich ruft eine automatische Prüfung jede Adresse auf. So steht es um die ${num(items.length)} Einträge:</p>
${shares(checks, items.length)}`)}
${section('reihung', 'Wie gereiht wird', `<p>Die Reihung ist eine Zahl von 0 bis 100 und entsteht ohne menschliches Zutun. Vier Dinge zählen, je breiter, desto mehr:</p>
<ol class="weights">${[
    [WEIGHT.reuse, 'Wiederverwendung', 'Wie viele andere Einträge bauen darauf auf?'],
    [WEIGHT.substance, 'Auskunft', 'Gibt es Dokumentation, einen Beispielaufruf, eine bekannte Lizenz, klaren Zugang?'],
    [WEIGHT.fresh, 'Aktualität', 'Bei Repositories der letzte Commit, bei gemeldeten Anwendungen das Meldejahr.'],
    [WEIGHT.stars, 'Zuspruch', 'Bei Repositories die GitHub-Sterne. Bei allem anderen entfällt dieser Teil.'],
  ].map(([w, label, text]) => `<li style="--w:${w}"><b>${label}</b><span>bis ${w} Punkte</span><p>${text}</p></li>`).join('')}</ol>
<p>Die Summe wird auf 100 umgerechnet. Ist ein Eintrag nicht erreichbar, fällt die Zahl auf null. Zugriffszahlen dieser Seite fließen nicht ein.</p>`)}
${section('auswertungen', 'Auswertungen', `<p>Beim täglichen Prüfen fällt mehr an, als in den Katalog passt. Drei Seiten zeigen es:</p>
<ul>${REPORTS.map(([id, label, text]) => `<li><a href="../${id}/">${label}</a>. ${text}</li>`).join('')}</ul>`)}
${osmSection(items)}
${section('grenzen', 'Was der Katalog nicht kann', `<ul>
<li>Beschreibungen stammen aus den Quellen selbst oder wurden automatisch erstellt. Sie können Fehler enthalten.</li>
<li>Die Markierung „KI-Bezug“ beruht auf Stichwörtern in der Beschreibung und ist unvollständig.</li>
<li>Erreichbar heißt, dass die Adresse antwortet. Ob ein Dienst inhaltlich noch gepflegt wird, prüft niemand.</li>
<li>Einträge mit dem Status „nicht prüfbar“ können tot sein, ohne dass der Katalog es merkt.</li>
<li>Die meisten Gemeinden veröffentlichen vor allem ihre Budgetdaten. Viele Lichtpunkte auf der Karte bedeuten also nicht viele verschiedene Datenarten.</li>
</ul>
<p>Etwas stimmt nicht? <a href="${esc(config.repo)}/issues/new">Fehler melden</a></p>`)}
${section('dank', 'Daten und Dank', `<p>Datensatzzahlen und Anwendungen: <a href="https://www.data.gv.at" rel="noopener">data.gv.at</a>. Grenzen der Bundesländer und Lage der Gemeinden: Statistik Austria, vereinfacht von Flooh Perlot, CC BY 4.0. Schrift: IBM Plex Sans.</p>`)}`,
    }),
  });
}

const KIND_LABEL = { endpoint: ['Endpunkt', 'Endpunkte'], layer: ['Ebene', 'Ebenen'], dataset: ['Datensatz', 'Datensätze'], publisher: ['Herausgeber', 'Herausgeber'] };

function kindSummary(resources) {
  const counts = {};
  for (const r of resources) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
  return Object.entries(counts).map(([kind, n]) => `${n} ${KIND_LABEL[kind][n === 1 ? 0 : 1]}`).join(', ');
}

// The individual endpoints, layers or datasets a source describes itself with. All text here comes from the source and is escaped.
function resourcesSection(e, pageOf) {
  const rs = e.resources;
  if (!rs.length) return '';
  const items = rs.map((r) => {
    const label = esc(r.title || r.name);
    const town = r.kind === 'publisher' ? pageOf?.(r.name) : null;
    const meta = [(r.formats ?? []).join(', '), r.updated ? `aktualisiert ${new Date(r.updated).toLocaleDateString('de-AT')}` : ''].filter(Boolean).join(', ');
    return `<li data-text="${esc([r.name, r.title, r.description].filter(Boolean).join(' ').toLowerCase())}">
      <span class="rtitle">${town ? `<a href="../../ort/${town}/">${label}</a>` : r.url ? `<a href="${esc(r.url)}" rel="noopener">${label}</a>` : label}</span>
      ${r.title && r.name && r.kind !== 'dataset' && r.kind !== 'publisher' ? `<code>${esc(r.name)}</code>` : ''}
      ${r.description && r.description !== r.title ? `<p>${town && r.url ? `<a href="${esc(r.url)}" rel="noopener">${esc(r.description)}</a>` : esc(r.description)}</p>` : ''}
      ${meta ? `<span class="rmeta">${esc(meta)}</span>` : ''}
    </li>`;
  }).join('\n');
  return `<h2 id="inhalte">Was es hier gibt</h2>
<p class="rcount"><span id="rcount">${kindSummary(rs)}</span>, automatisch aus der Selbstbeschreibung der Quelle gelesen am ${new Date(e.resources_fetched).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })}.</p>
${rs.length > 12 ? `<label class="find small">${icon('suche')}<span class="sr">Inhalte durchsuchen</span><input id="rq" type="search" placeholder="Inhalte durchsuchen" autocomplete="off"></label>` : ''}
<ul class="resources" id="resources">${items}</ul>
<p class="more"><button type="button" class="btn" id="rall" hidden></button></p>
<p class="empty" id="rempty" hidden>Kein Inhalt passt zu dieser Suche.</p>`;
}

// Everything the atlas draws, in one compact file.
export function atlasData(items) {
  // Every municipality has a page, so every one is on the map, also those that publish nothing themselves.
  const { places } = readJson(join(CATALOG, 'orte.json')), own = readJson(join(CATALOG, 'gemeinde-daten.json')).places, slugs = placeSlugs(places);
  const towns = places.filter((p) => p.code[0] !== '9' || p.code === '90001').map((p) => [p.name, p.state, p.lon, p.lat, own[p.code]?.total ?? 0, slugs.get(p.code), p.district, p.population]);
  return {
    themes: THEMES.map(({ id, label, color }) => ({ id, label, color })),
    laender: GEO,
    places: PLACES,
    capitals: Object.fromEntries(Object.entries(CAPITALS).filter(([, place]) => PLACES[place])),
    towns,
    entries: items.map((e) => ({ id: e.id, name: e.name, type: e.type, theme: e.theme, level: e.provider.level, provider: e.provider.name, land: e.land, place: e.place ?? null, ai: e.ai === true, score: e.score, year: e.year, summary: e.summary, builds_on: e.builds_on ?? [], used_by: e.used_by })),
  };
}

function atlasPage(items, resourceCount) {
  return page({
    title: `Karte | ${config.title}`,
    description: 'Vier Ansichten auf den Katalog: wo in Österreich offene Daten entstehen, was es zu welchem Thema gibt, wer worauf aufbaut und wie alles seit 2012 gewachsen ist.',
    root: '../',
    bodyClass: 'atlas-page',
    active: 'karte',
    body: `<main class="atlas" id="inhalt">
<h1 class="sr">Karte und Atlas der Quellen und Projekte</h1>
<div class="abar">
  <div class="atabs" role="group" aria-label="Ansicht wählen">
    <button type="button" data-view="map" aria-pressed="true">Landkarte</button>
    <button type="button" data-view="galaxy" aria-pressed="false">Galaxie</button>
    <button type="button" data-view="flow" aria-pressed="false">Geflecht</button>
    <button type="button" data-view="time" aria-pressed="false">Zeitreise</button>
  </div>
  <label class="asearch">${icon('suche')}<span class="sr">In der Karte suchen</span>
    <input id="aq" type="search" placeholder="Gemeinde oder Eintrag suchen" autocomplete="off" data-search>
  </label>
  <button type="button" class="athemes" popovertarget="aguide">Themen</button>
</div>
<div class="abody">
  <div class="aside">
    <aside id="apanel" class="apanel" aria-label="Ausgewählt" hidden></aside>
    <div id="aguide" class="aguide" popover>
      <h2 id="athemes">Themen</h2>
      <div id="alegend" class="alegend" role="group" aria-labelledby="athemes"></div>
      <h2 id="aways">Einstiege</h2>
      <div class="apresets" role="group" aria-labelledby="aways">
        <button type="button" data-preset="gemeinde" aria-pressed="false">Meine Gemeinde finden</button>
        <button type="button" data-preset="wien" aria-pressed="false">Wer nutzt Wiener Daten?</button>
        <button type="button" data-preset="ki" aria-pressed="false">KI-Projekte</button>
      </div>
    </div>
  </div>
  <div class="astage">
    <canvas id="atlas" tabindex="0"
      aria-label="Karte mit ${items.length} Einträgen und ${resourceCount} Inhalten in vier Ansichten: Landkarte zeigt jede Gemeinde mit offenen Daten. Galaxie zeigt jeden Eintrag als Kreis, gruppiert nach Thema oder Quelle. Geflecht zeigt Quellen und die Projekte, die darauf aufbauen. Zeitreise zeigt das Wachstum über die Jahre. Dieselben Daten stehen als Liste im Katalog."></canvas>
    <p id="astatus" class="astatus" aria-live="polite">Karte wird geladen</p>
    <div class="azoom" role="group" aria-label="Ausschnitt">
      <button type="button" id="azout" aria-label="Verkleinern">−</button>
      <button type="button" id="azin" aria-label="Vergrößern">+</button>
      <button type="button" id="afit">Alles zeigen</button>
    </div>
    <div id="agroup" class="agroup" role="group" aria-label="Gruppieren" hidden>
      <button type="button" data-group="quelle" aria-pressed="true">Nach Quelle</button>
      <button type="button" data-group="thema" aria-pressed="false">Nach Thema</button>
    </div>
    <div id="atime" class="atime" hidden>
      <button type="button" id="aplay">Abspielen</button>
      <label><span class="sr">Jahr</span><input id="ayear" type="range" step="1"></label>
      <output id="ayearlabel" for="ayear"></output>
    </div>
    <p id="atip" class="atip" hidden></p>
  </div>
</div>
</main>
<script src="${asset('../', 'atlas.js')}" defer></script>`,
  });
}

// ---- Lebensdauer: what became of the applications registered on data.gv.at ----

const FATES = [
  { id: 'lebt', label: 'antwortet', color: 'var(--alive)' },
  { id: 'unklar', label: 'nicht prüfbar', color: 'var(--unsure)' },
  { id: 'tot', label: 'antwortet nicht mehr', color: 'var(--gone)' },
];

// The fate of one registered application: its address still answers, refuses the check, or no longer answers.
// Applications without an address of their own, and duplicates, cannot tell and are left out (null).
export function fateOf(record, statusMap, ids) {
  if (record.status === 'aufgenommen') {
    if (!ids.has(record.entry)) return null;
    const s = statusMap[record.entry];
    // Taken over today and not yet checked: the import itself has just seen it answer.
    if (!s) return 'lebt';
    if (s.archived || s.status === 'down' || s.status === 'degraded') return 'tot';
    return s.status === 'blocked' || s.status === 'moved' ? 'unklar' : 'lebt';
  }
  return /antwortet nicht|nicht gefunden/.test(record.reason ?? '') ? 'tot' : null;
}

const tally = (list) => {
  const t = { n: list.length, lebt: 0, unklar: 0, tot: 0 };
  for (const r of list) t[r.fate]++;
  return t;
};

export function survival(imported, statusMap, ids, names = new Map()) {
  const rows = Object.values(imported).map((r) => ({ year: r.year ?? null, sources: r.sources ?? [], fate: fateOf(r, statusMap, ids) })).filter((r) => r.fate);
  const years = [...new Set(rows.map((r) => r.year).filter(Boolean))].sort((a, b) => a - b)
    .map((year) => ({ year, ...tally(rows.filter((r) => r.year === year)) }));
  const sources = [...new Set(rows.flatMap((r) => r.sources))]
    .map((id) => ({ id, name: names.get(id) ?? id, ...tally(rows.filter((r) => r.sources.includes(id))) }))
    .filter((s) => s.n >= 10)
    .sort((a, b) => b.lebt / b.n - a.lebt / a.n || b.n - a.n);
  return { registered: Object.keys(imported).length, total: tally(rows), years, sources };
}

const pct = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);

// One horizontal bar per row, split into the three fates. Numbers stand next to each bar so colour is never the only cue.
function fateBars(rows, label) {
  return `<ol class="fates">${rows.map((r) => `
  <li><span class="flabel">${label(r)}</span><span class="fbar">${FATES.map((f) => (r[f.id] ? `<i class="f-${f.id}" style="--w:${(100 * r[f.id]) / r.n}%;--c:${f.color}" title="${r[f.id]} von ${r.n}: ${f.label}"></i>` : '')).join('')}</span><span class="fval"><b>${pct(r.lebt, r.n)} %</b> von ${num(r.n)}</span></li>`).join('')}
</ol>`;
}

function fateTable(rows, head, label) {
  return `<details class="ftable"><summary>Als Tabelle</summary><table class="tbl"><thead><tr><th>${head}</th><th>Gemeldet</th>${FATES.map((f) => `<th>${f.label}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><td>${label(r)}</td><td>${num(r.n)}</td>${FATES.map((f) => `<td>${num(r[f.id])}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
}

// Share of each year's applications that still answer. The line is stretched to the box; dots, labels and the reading
// for each year are HTML on top of it, so they keep their size on every screen.
function curve(years) {
  const at = (i) => ((i + 0.5) / years.length) * 100, share = (y) => pct(y.lebt, y.n);
  const line = years.map((y, i) => `${at(i).toFixed(2)} ${100 - share(y)}`).join('L');
  const low = years.reduce((m, y, i) => (share(y) < share(years[m]) ? i : m), 0);
  return `<div class="curve">
<div class="cplot">
<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="cgrid" d="M0 0H100M0 50H100M0 100H100"/><path class="carea" d="M${at(0)} 100L${line}L${at(years.length - 1)} 100Z"/><path class="cline" d="M${line}"/></svg>
<p class="cy" aria-hidden="true"><span>100 %</span><span>50 %</span><span>0</span></p>
<ol>${years.map((y, i) => `<li${i === low ? ' class="named low"' : i === 0 || i === years.length - 1 ? ' class="named"' : ''} style="--y:${share(y)}%"><i></i><b>${share(y)} %</b><span class="ctip"><strong>${y.year}</strong> ${num(y.lebt)} von ${num(y.n)} antworten</span><span class="cx">${y.year}</span></li>`).join('')}</ol>
</div>
</div>`;
}

function lifespanPage(data) {
  const { total, years, sources } = data;
  const shown = years.filter((y) => y.n >= 5);
  const early = shown.slice(0, 4);
  const earlyT = tally([]);
  for (const y of early) for (const f of ['n', 'lebt', 'unklar', 'tot']) earlyT[f] += y[f];
  const recent = shown.filter((y) => y.year >= new Date().getFullYear() - 3);
  const recentT = tally([]);
  for (const y of recent) for (const f of ['n', 'lebt', 'unklar', 'tot']) recentT[f] += y[f];
  const legend = `<ul class="flegend">${FATES.map((f) => `<li><i class="f-${f.id}" style="--c:${f.color}"></i>${f.label}</li>`).join('')}</ul>`;
  return page({
    title: `Was aus den Apps wurde | ${config.title}`,
    description: `Von ${num(total.n)} auf data.gv.at gemeldeten Anwendungen mit eigener Adresse antworten noch ${pct(total.lebt, total.n)} Prozent. Ausgewertet nach Meldejahr und Datenquelle.`,
    root: '../',
    active: 'lebensdauer',
    body: sub({
      root: '../',
      title: 'Was aus den Apps wurde',
      lede: `Seit 2012 melden Entwicklerinnen und Entwickler auf data.gv.at, was sie aus offenen Daten gebaut haben. Von ${num(total.n)} Anwendungen mit eigener Adresse antworten heute noch ${num(total.lebt)}, also ${pct(total.lebt, total.n)} Prozent.`,
      cls: 'over',
      body: `<section class="chart" id="jahre">
<h2>Je jünger, desto eher noch da</h2>
<p>Anteil der gemeldeten Anwendungen, deren Adresse heute noch antwortet, nach Meldejahr</p>
${curve(shown)}
${fateTable(shown, 'Jahr', (r) => r.year)}
</section>
<div class="stats">
  <p><b>${pct(earlyT.lebt, earlyT.n)} %</b> der ${num(earlyT.n)} Anwendungen aus ${early[0]?.year} bis ${early.at(-1)?.year} antworten noch</p>
  <p><b>${pct(recentT.lebt, recentT.n)} %</b> der ${num(recentT.n)} Anwendungen aus ${recent[0]?.year} bis ${recent.at(-1)?.year}</p>
  <p><b>${num(total.tot)}</b> Adressen antworten nicht mehr</p>
</div>
${section('quellen', 'Nach Datenquelle', `<p>Anwendungen, die Daten dieser Quelle nutzen, laut ihrer Meldung. Eine Anwendung kann mehrere Quellen nutzen. Gezeigt sind Quellen mit mindestens zehn Anwendungen.</p>
${legend}
${fateBars(sources, (r) => `<a href="../e/${r.id}/">${esc(r.name)}</a>`)}
${fateTable(sources, 'Quelle', (r) => `<a href="../e/${r.id}/">${esc(r.name)}</a>`)}`)}
${section('methode', 'Wie das gezählt wird', `<ul>
<li><strong>Grundlage</strong> sind alle ${num(data.registered)} Anwendungen, die der Katalog auf data.gv.at gefunden hat. Das Meldejahr und die genutzten Quellen stammen aus der Meldung.</li>
<li><strong>Antwortet</strong> heißt: Die gemeldete Adresse liefert eine Seite und keine erkennbare Fehlerseite. Ob die Anwendung dahinter noch funktioniert oder gepflegt wird, prüft niemand. Eine Adresse, die inzwischen auf etwas ganz anderes zeigt, zählt also noch als lebendig.</li>
<li><strong>Antwortet nicht mehr</strong> heißt: Die Adresse war bei drei Versuchen im Abstand von einer Woche nicht erreichbar, oder sie zeigt seit einer Woche „nicht gefunden“, oder ein Eintrag im Katalog ist seither ausgefallen.</li>
<li><strong>Nicht prüfbar</strong> sind Adressen, die automatische Abrufe abweisen.</li>
<li><strong>Nicht gezählt</strong> sind Meldungen ohne eigene Adresse, nur mit einem Link auf ein Social-Media-Konto oder eine Archivkopie, und doppelte Meldungen.</li>
<li>Viele Anwendungen sind nie als Dauerbetrieb gedacht gewesen: Abschlussarbeiten, Wettbewerbsbeiträge, Prototypen. Dass sie verschwinden, ist kein Versagen. Die Zahlen zeigen, wie viel davon heute noch nachzunutzen ist.</li>
</ul>
<p>Die Zahlen werden täglich neu berechnet und stehen als <a href="../api/v1/lebensdauer.json">JSON</a> bereit. Die lebenden Anwendungen stehen im <a href="../?sort=neu#katalog">Katalog</a>. Wie es den Datensätzen selbst geht, zeigt die Auswertung <a href="../tote-links/">Tote Links auf data.gv.at</a>.</p>`)}`,
    }),
  });
}

// ---- Tote Links: datasets on data.gv.at whose links lead nowhere, from catalog/links.json ----

const LINK_GROUPS = [
  { key: 'dead_datasets', cls: 'dead', label: 'Server existiert nicht', color: 'var(--red)', text: 'Datensätze haben nur Links auf Server, die es nicht gibt' },
  { key: 'unchecked_datasets', cls: 'unklar', label: 'nicht prüfbar', color: 'var(--unsure)', text: 'Datensätze liegen auf Servern, die sich automatisch nicht prüfen lassen' },
  { key: 'answering_datasets', cls: 'lebt', label: 'Server antwortet', color: 'var(--alive)', text: 'Datensätze liegen auf Servern, die antworten' },
  { key: 'no_links', cls: 'tot', label: 'ohne Link', color: 'var(--gone)' },
];

// What a missing server used to hold and where the data can still be found. Checked by hand.
const GONE_NOTES = {
  'vrv97.offenerhaushalt.at': 'Rechnungsabschlüsse und Voranschläge von Gemeinden, fast alle aus den Jahren 2001 bis 2019. Einnahmen, Ausgaben und Schulden aller Gemeinden für 2000 bis 2019 gibt es weiterhin bei Statistik Austria: <a href="https://www.data.gv.at/datasets/ee729737-3b88-35cd-b03d-187260b85b26" rel="noopener">Ausgewählte Haushaltsdaten</a>.',
};

const datasetLink = (x) => `<a href="https://www.data.gv.at/datasets/${encodeURIComponent(x.id)}" rel="noopener">${esc(x.title || x.id)}</a>`;
const datasetsN = (n) => (n === 1 ? '1 Datensatz' : `${num(n)} Datensätze`);

export function deadLinksPage(data) {
  const share = pct(data.dead_datasets, data.datasets);
  const counts = { ...data, no_links: data.datasets - data.with_links };
  const groups = LINK_GROUPS.map((g) => ({ ...g, n: counts[g.key] })).filter((g) => g.n);
  const [top] = data.gone;
  const mostly = top && top.datasets >= 0.9 * data.dead_datasets ? ` Fast alle zeigen auf denselben Server, <span class="host">${esc(top.host)}</span>.` : '';
  const { sampled, unchecked } = data;
  const examples = (list) => `<span class="sub">${list[0].publisher ? `${esc(list[0].publisher)}: ` : 'Beispiel: '}${datasetLink(list[0])}</span>`;
  const missingRows = sampled.hosts.map((h) => `<tr><td><span class="host">${esc(h.host)}</span>${examples(h.examples)}</td><td class="n">${num(h.missing)} von ${num(h.checked)}</td><td class="n">${num(h.datasets)}</td></tr>`);
  const missingTable = (rows) => `<table class="tbl hosts"><thead><tr><th>Server</th><th class="n">Fehlen</th><th class="n">Datensätze</th></tr></thead><tbody>${rows.join('\n')}</tbody></table>`;
  const SHOWN = 12;
  const big = unchecked.filter((h) => h.datasets >= 10);
  return page({
    title: `Tote Links auf data.gv.at | ${config.title}`,
    description: `${num(data.dead_datasets)} von ${num(data.datasets)} Datensätzen auf data.gv.at haben nur Links auf Server, die es nicht gibt. Welche Server fehlen und wie geprüft wird.`,
    root: '../',
    active: 'tote-links',
    body: sub({
      root: '../',
      title: 'Tote Links auf data.gv.at',
      lede: `Der Katalog der Verwaltung verzeichnet ${num(data.datasets)} Datensätze. Bei ${num(data.dead_datasets)} davon, also ${share} Prozent, führt jeder Link zu einem Server, den es nicht gibt.${mostly}`,
      cls: 'over',
      body: `<section class="chart" id="ueberblick">
<h2>Was hinter den Datensätzen steht</h2>
<p>Alle ${num(data.datasets)} Datensätze, geprüft am ${dateDe(data.checked)}</p>
<div class="fbar tall" role="img" aria-label="${groups.map((g) => `${g.label}: ${num(g.n)}`).join(', ')}">${groups.map((g) => `<i class="f-${g.cls}" style="--w:${(100 * g.n) / data.datasets}%;--c:${g.color}" title="${esc(g.label)}: ${num(g.n)}"></i>`).join('')}</div>
<ul class="flegend">${groups.map((g) => `<li><i class="f-${g.cls}" style="--c:${g.color}"></i>${g.label} <b>${num(g.n)}</b></li>`).join('')}</ul>
</section>
<div class="stats">
  ${groups.filter((g) => g.text).map((g) => `<p><b>${pct(g.n, data.datasets)} %</b> der ${g.text}</p>`).join('\n  ')}
</div>
${section('server', 'Server, die es nicht gibt', `<p>Auf diese ${num(data.hosts.gone)} Adressen verweisen Datensätze, aber kein Nameserver kennt sie. Manche Server wurden abgeschaltet, andere Adressen waren von Anfang an falsch eingetragen. Betroffen sind Datensätze von ${num(data.dead_publishers)} Herausgebern.</p>
<table class="tbl hosts"><thead><tr><th>Server</th><th class="n">Datensätze</th></tr></thead><tbody>${data.gone.map((g) => `<tr><td><span class="host">${esc(g.host)}</span>${GONE_NOTES[g.host] ? `<p>${GONE_NOTES[g.host]}</p>` : ''}${examples(g.examples)}</td><td class="n">${num(g.datasets)}</td></tr>`).join('\n')}</tbody></table>`)}
${sampled.hosts.length ? section('stichprobe', 'Stichprobe bei den übrigen', `<p>Von jedem Server, den es gibt, wurden bis zu ${num(sampled.per_host)} Links aufgerufen, zusammen ${num(sampled.links)}. Davon melden ${num(sampled.weg)}, dass es die Datei oder Seite nicht mehr gibt, ${num(sampled.offen)} ließen sich nicht prüfen. Auf diesen ${num(sampled.hosts.length)} Servern fehlt etwas:</p>
${missingTable(missingRows.slice(0, SHOWN))}
${missingRows.length > SHOWN ? `<details class="ftable"><summary>${num(missingRows.length - SHOWN)} weitere Server</summary>${missingTable(missingRows.slice(SHOWN))}</details>` : ''}`) : ''}
${big.length ? section('offen', 'Nicht prüfbar', `<p>Diese Server weisen automatische Abrufe ab oder haben nicht geantwortet. Ihre Daten können für Menschen im Browser trotzdem da sein.</p>
<ul class="watched">${big.map((h) => `<li><span class="host">${esc(h.host)}</span><span>${datasetsN(h.datasets)}</span></li>`).join('')}</ul>${unchecked.length > big.length ? `
<p>Dazu kommen ${num(unchecked.length - big.length)} Server mit jeweils weniger als zehn Datensätzen.</p>` : ''}`) : ''}
${section('methode', 'Wie das geprüft wird', `<ul>
<li><strong>Grundlage</strong> sind alle Datensätze, die data.gv.at über seine Schnittstelle ausgibt, mit zusammen ${num(data.links)} Links auf ${num(data.hosts.total)} Servern. Die Prüfung läuft einmal pro Woche.</li>
<li><strong>Server existiert nicht</strong> heißt: Drei voneinander unabhängige Nameserver kennen die Adresse nicht. Das ist für jeden Link geprüft, nicht hochgerechnet.</li>
<li><strong>Nicht gefunden</strong> heißt: Der Server selbst meldet zweimal hintereinander, dass es die Seite nicht gibt. Hat ein Server keinen einzigen Link bestätigt, gilt das nur, wenn wenigstens seine Startseite antwortet.</li>
<li><strong>Die Stichprobe</strong> ist keine Hochrechnung. Sie wechselt von Woche zu Woche, damit mit der Zeit andere Links an die Reihe kommen.</li>
<li><strong>Server antwortet</strong> heißt nicht, dass jeder Link funktioniert oder dass die Daten aktuell sind.</li>
</ul>
<p>Alle Zahlen und Beispiele stehen als <a href="../api/v1/tote-links.json">JSON</a> bereit. Wie es den gemeldeten Anwendungen geht, zeigt die Auswertung <a href="../lebensdauer/">Was aus den Apps wurde</a>.</p>`)}`,
    }),
  });
}

// ---- Abzeichen: a small image sources can put on their own site ----

const projectsUsing = (e, byId) => e.used_by.filter((id) => ['project', 'product'].includes(byId.get(id)?.type)).length;

export function badgeSvg(count) {
  const left = 'Agent Hub Austria';
  const right = `${num(count)} ${count === 1 ? 'Projekt baut' : 'Projekte bauen'} darauf`;
  // Fonts differ between systems; textLength pins every text to the width the badge was laid out for.
  const width = (text) => Math.round(text.length * 6.4);
  const lw = 6 + 10 + 5 + width(left) + 7;
  const rw = 7 + width(right) + 7;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + rw}" height="20" role="img" aria-label="${esc(left)}: ${esc(right)}">
<title>${esc(left)}: ${esc(right)}</title>
<clipPath id="r"><rect width="${lw + rw}" height="20" rx="3"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#0b1020"/><rect x="${lw}" width="${rw}" height="20" fill="#17704f"/></g>
<rect x="6" y="5" width="10" height="10" fill="#c8102e"/><rect x="6" y="8.33" width="10" height="3.33" fill="#fff"/>
<g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="21" y="14" textLength="${width(left)}" lengthAdjust="spacingAndGlyphs">${esc(left)}</text><text x="${lw + 7}" y="14" textLength="${width(right)}" lengthAdjust="spacingAndGlyphs">${esc(right)}</text></g>
</svg>
`;
}

function badgeSection(e, byId) {
  const n = projectsUsing(e, byId);
  if (!n) return '';
  const img = `${SITE_URL}/badge/${e.id}.svg`;
  const link = `${SITE_URL}/e/${e.id}/`;
  const alt = `${n} ${n === 1 ? 'Projekt baut' : 'Projekte bauen'} auf ${e.name} auf`;
  return `<details class="fold" id="abzeichen"><summary>Abzeichen für die eigene Website${icon('winkel')}</summary>
<p>Es zeigt, wie viele Projekte im Katalog auf ${esc(e.name)} aufbauen. Die Zahl wird täglich aktualisiert.</p>
<p><a href="${esc(link)}"><img src="../../badge/${e.id}.svg" alt="${esc(alt)}"></a></p>
${codeBox('HTML', `<a href="${link}"><img src="${img}" alt="${alt}"></a>`)}
${codeBox('Markdown', `[![${alt}](${img})](${link})`)}</details>`;
}

// ---- Änderungen: what sources added or dropped, and who is affected ----

const dateDe = (d) => new Date(d).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' });
const itemLabel = (r) => `${esc(r.title ?? r.name)}${r.title && r.kind === 'layer' ? ` <code>${esc(r.name)}</code>` : ''}`;
const itemLink = (r) => (r.url ? `<a href="${esc(r.url)}" rel="noopener">${itemLabel(r)}</a>` : itemLabel(r));

function changeArticle(ev, byId, root, dated = true) {
  const src = byId.get(ev.entry);
  const users = src?.used_by.length ?? 0;
  const list = (items, total, sign, label) => (total ? `<h4>${num(total)} ${label}</h4><ul class="clist">${items.map((r) => `<li><span aria-hidden="true">${sign}</span> ${itemLink(r)}</li>`).join('')}${total > items.length ? `<li>und ${num(total - items.length)} weitere</li>` : ''}</ul>` : '');
  const parts = [ev.added_total ? `${num(ev.added_total)} neu` : '', ev.removed_total ? `${num(ev.removed_total)} entfernt` : ''].filter(Boolean).join(', ');
  return `<article class="change">
  <h3>${dated ? `<time datetime="${ev.date}">${dateDe(ev.date)}</time> ` : ''}<a href="${root}e/${ev.entry}/">${esc(src?.name ?? ev.entry)}</a></h3>
  <p>${parts}.${users ? ` <a href="${root}e/${ev.entry}/#nutzer">${builders(users)}</a>.` : ''}</p>
  <details><summary>Was sich geändert hat</summary>${list(ev.removed, ev.removed_total, '−', 'entfernt')}${list(ev.added, ev.added_total, '+', 'neu')}</details>
</article>`;
}

// The sources whose changes matter to an entry: itself, if it is watched, and everything it builds on that is.
const watchedFor = (e, byId) => [e.id, ...(e.builds_on ?? [])].filter((id) => byId.get(id)?.resources_fetched);

function changesSection(e, byId, events) {
  const watched = watchedFor(e, byId);
  if (!watched.length) return '';
  const mine = events.filter((ev) => watched.includes(ev.entry)).slice(0, 5);
  const names = watched.map((id) => esc(byId.get(id).name)).join(', ');
  return `<h2 id="aenderungen">Änderungen an ${watched.length === 1 && watched[0] === e.id ? 'dieser Quelle' : 'den Quellen'}</h2>
<p>Beobachtet ${watched.length === 1 && watched[0] === e.id ? 'wird, was diese Quelle über sich selbst verzeichnet' : `wird: ${names}`}. Neue und verschwundene Inhalte erscheinen hier und im <a href="../../feeds/${e.id}.xml">Feed</a>.</p>
${mine.length ? mine.map((ev) => changeArticle(ev, byId, '../../')).join('\n') : '<p>Seit Beginn der Beobachtung wurde keine Änderung festgestellt.</p>'}`;
}

// A worked example: what comes out, how the sources fit together, and the script to run.
function examplePage({ run, rows }, code) {
  const de = (n, digits = 0) => n.toLocaleString('de-AT', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const total = rows.reduce((n, r) => n + r.fountains, 0), people = rows.reduce((n, r) => n + r.population, 0);
  // "7., Neubau" -> number and name
  const parts = (r) => r.district.split('., ');
  const [[n1, first], [n2, last]] = [rows[0], rows.at(-1)].map(parts);
  return page({
    title: `Trinkbrunnen je Einwohner in Wien | ${config.title}`,
    description: 'Ein Beispiel, das Geodaten der Stadt Wien mit Einwohnerzahlen der Statistik Austria verbindet. Mit fertigem Python-Code.',
    root: '../../',
    image: 'trinkbrunnen',
    active: 'beispiele',
    body: sub({
      root: '../../',
      crumbs: '<a href="../">Beispiele</a>',
      title: 'Trinkbrunnen je Einwohner in Wien',
      lede: `Im ${n1}. Bezirk (${esc(first)}) kommen ${de(rows[0].per_10000, 1)} Trinkbrunnen auf 10.000 Einwohner, im ${n2}. (${esc(last)}) nur ${de(rows.at(-1).per_10000, 1)}. Das Beispiel zeigt, wie man zwei Anbieter über einen gemeinsamen Schlüssel verbindet.`,
      links: LINKS([['Code herunterladen', '../trinkbrunnen.py'], ['Ergebnis als JSON', '../../api/v1/beispiele.json']]),
      body: `${section('ergebnis', 'Ergebnis', `<table class="tbl">
<thead><tr><th>Bezirk</th><th class="n">Brunnen</th><th class="n">Einwohner</th><th class="n">je 10.000</th></tr></thead>
<tbody>
${rows.map((r) => `<tr><td>${esc(parts(r).join('. '))}</td><td class="n">${de(r.fountains)}</td><td class="n">${de(r.population)}</td><td class="n">${de(r.per_10000, 1)}</td></tr>`).join('\n')}
<tr><td>Wien</td><td class="n">${de(total)}</td><td class="n">${de(people)}</td><td class="n">${de((total / people) * 10000, 1)}</td></tr>
</tbody>
</table>
<p>Gerechnet am ${new Date(run).toLocaleDateString('de-AT')}. Quellen: Stadt Wien – data.wien.gv.at, Statistik Austria – data.statistik.gv.at, beide CC BY 4.0.</p>`)}
${section('weg', 'So hängt es zusammen', `<ol>
<li>Die Stadt Wien liefert <a href="../../e/wien-ogd/">Brunnen und Bezirksgrenzen</a>. Ein Brunnen kennt seinen Bezirk nicht, also prüft das Programm, in welcher Fläche er liegt.</li>
<li>Jede Bezirksgrenze trägt im Feld <code>STATAUSTRIA_GEM_CODE</code> die Gemeindekennziffer der <a href="../../e/statistik-austria-ogd/">Statistik Austria</a>, etwa 90701 für Neubau.</li>
<li>Unter derselben Kennziffer steht die Einwohnerzahl in <a href="../../api/v1/orte.json"><code>orte.json</code></a>.</li>
</ol>`)}
${section('fallen', 'Worauf man achten muss', `<ul>
<li>Die Ebene heißt Trinkbrunnen, enthält aber auch Zierbrunnen, Spielbrunnen und Nebelduschen. Gezählt werden hier nur Trinkbrunnen und Trinkhydranten. Auslaufbrunnen sind nicht dabei.</li>
<li>Ob ein Brunnen gerade in Betrieb ist, steht nicht in den Daten.</li>
<li>Im 1. Bezirk wohnen wenige Menschen, aber viele sind untertags dort. Je Einwohner steht er deshalb besonders gut da.</li>
</ul>`)}
${section('code', 'Der Code', `<p>Braucht nur Python ab 3.9 und schreibt eine CSV-Tabelle. Dauert etwa 15 Sekunden.</p>
${codeBox('Ausführen', `curl -sO ${SITE_URL}/beispiele/trinkbrunnen.py\npython3 trinkbrunnen.py > trinkbrunnen.csv`)}
${codeBox('trinkbrunnen.py', code)}`)}`,
    }),
  });
}

function changesPage(items, byId, events, since) {
  const watched = items.filter((e) => e.resources_fetched).sort((a, b) => b.used_by.length - a.used_by.length || a.name.localeCompare(b.name, 'de'));
  const reuse = watched.filter((e) => e.used_by.length), rest = watched.filter((e) => !e.used_by.length);
  const towns = rest.filter((e) => e.id.startsWith('gemeinden-')), others = rest.filter((e) => !towns.includes(e));
  // The day of the last reading is said once. Only a source that was read on another day carries its own date.
  const last = watched.map((e) => e.resources_fetched).sort().at(-1);
  const own = (e) => (dateDe(e.resources_fetched) === dateDe(last) ? '' : `, gelesen am ${dateDe(e.resources_fetched)}`);
  const holds = (e) => `${kindSummary(e.resources) || 'keine Inhalte'}${own(e)}`;
  const plain = (list, name = (e) => e.name) => `<ul class="watched">${list.map((e) => `<li><a href="../e/${e.id}/">${esc(name(e))}</a><span>${holds(e)}</span></li>`).join('')}</ul>`;
  const days = [...new Set(events.slice(0, 60).map((ev) => ev.date))];
  return page({
    title: `Änderungen an den Quellen | ${config.title}`,
    description: 'Welche Endpunkte, Kartenebenen und Datensätze die Quellen neu anbieten oder nicht mehr anbieten, und welche Projekte davon betroffen sind. Als Feed abonnierbar.',
    root: '../',
    active: 'aenderungen',
    body: sub({
      root: '../',
      title: 'Änderungen an den Quellen',
      lede: 'Wer auf einer Schnittstelle aufbaut, merkt meist erst am Fehler, dass eine Kartenebene oder ein Datensatz verschwunden ist. Hier steht es vorher.',
      links: LINKS([['Alle Änderungen als Feed', '../aenderungen.xml'], ['Als JSON', '../api/v1/changes.json']]),
      body: `${section('neu', 'Zuletzt', events.length ? days.map((day) => `<h3 class="day"><time datetime="${day}">${dateDe(day)}</time></h3>${events.slice(0, 60).filter((ev) => ev.date === day).map((ev) => changeArticle(ev, byId, '../', false)).join('\n')}`).join('\n') : `<p>Noch keine Änderung festgestellt${since ? `. Die Beobachtung läuft seit ${dateDe(since)}` : ''}. Verglichen wird nur, wenn eine Quelle vollständig geantwortet hat, damit ein Ausfall nicht als Verschwinden gilt.</p>`)}
${section('quellen', 'Beobachtete Quellen', `<p>Der Katalog liest jede Woche, was ${num(watched.length)} Quellen über sich selbst verzeichnen${last ? `, zuletzt am ${dateDe(last)}` : ''}: Endpunkte aus OpenAPI-Beschreibungen, Ebenen aus den Verzeichnissen der Geodienste, Datensätze und Herausgeber von data.gv.at. Auf ${num(reuse.length)} davon bauen Einträge im Katalog auf.</p>
<table class="tbl">
<thead><tr><th>Quelle</th><th class="n">Bauen darauf</th><th>Feed</th></tr></thead>
<tbody>
${reuse.map((e) => `<tr><td><a href="../e/${e.id}/">${esc(e.name)}</a><span class="sub">${holds(e)}</span></td><td class="n">${num(e.used_by.length)}</td><td><a href="../feeds/${e.id}.xml" aria-label="Feed von ${esc(e.name)}">Feed</a></td></tr>`).join('\n')}
</tbody>
</table>`)}
${towns.length ? section('gemeinden', 'Gemeinden nach Bundesland', plain(towns, (e) => (GEO[e.land] ? e.land : e.name))) : ''}
${others.length ? section('weitere', 'Weitere Quellen', `${plain(others)}
<p>Jede Quelle hat einen eigenen Feed, er steht auf ihrer Seite unter „Änderungen“. Die Seite eines Projekts zeigt die Änderungen an allen Quellen, auf denen es aufbaut.</p>`) : ''}`,
    }),
  });
}

const xmlEsc = esc;

function atomFeed({ id, title, link, events, byId }) {
  const updated = events[0] ? `${events[0].date}T00:00:00Z` : '2026-12-21T00:00:00Z';
  const items = events.slice(0, 50).map((ev) => {
    const src = byId.get(ev.entry);
    const name = src?.name ?? ev.entry;
    const summary = [ev.added_total ? `${ev.added_total} neu` : '', ev.removed_total ? `${ev.removed_total} entfernt` : ''].filter(Boolean).join(', ');
    const lines = [...ev.removed.map((r) => `− ${r.title ?? r.name}`), ...ev.added.map((r) => `+ ${r.title ?? r.name}`)];
    const more = ev.added_total + ev.removed_total - lines.length;
    return `<entry>
<id>${xmlEsc(`${SITE_URL}/aenderungen/#${ev.entry}-${ev.date}`)}</id>
<title>${xmlEsc(`${name}: ${summary}`)}</title>
<updated>${ev.date}T00:00:00Z</updated>
<link href="${xmlEsc(`${SITE_URL}/e/${ev.entry}/`)}"/>
<content type="text">${xmlEsc([...lines, ...(more > 0 ? [`und ${more} weitere`] : [])].join('\n'))}</content>
</entry>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<id>${xmlEsc(id)}</id>
<title>${xmlEsc(title)}</title>
<updated>${updated}</updated>
<author><name>${xmlEsc(config.title)}</name></author>
<link rel="self" href="${xmlEsc(id)}"/>
<link href="${xmlEsc(link)}"/>
${items}
</feed>
`;
}

// llms.txt stays short enough to read in one go: how to ask, then the sources. llms-full.txt adds the projects.
function llmsTxt(items, full, snapshots) {
  const line = (e) => `- [${e.name}](${SITE_URL}/api/v1/entries/${e.id}.json): ${TYPE_LABEL[shelfOf(e)]}, ${e.provider.name}, ${AUTH_LABEL[e.access.auth]}. ${e.summary}`;
  const sources = items.filter((e) => e.type === 'api' || e.type === 'data-service');
  const projects = items.filter((e) => !sources.includes(e) && !e.reuse);
  const blocks = items.filter((e) => e.reuse);
  const block = (e) => `- [${e.name}](${SITE_URL}/api/v1/entries/${e.id}.json): ${[e.reuse.command ? `\`${e.reuse.command}\`` : 'Home Assistant (HACS)', e.reuse.license, e.reuse.language, e.builds_on?.length ? `uses ${e.builds_on.join(', ')}` : ''].filter(Boolean).join(', ')}. ${/^.{20,}?[.!?](?= [A-ZÄÖÜ]|$)/.exec(e.summary)?.[0] ?? e.summary}`;
  const ask = MCP_URL ? `
- MCP server (best way, no key): ${MCP_URL}
  Search, details of every entry, and live answers: Vienna departures, weather, Austrian law, electricity and fuel prices, companies.
- Without MCP: GET ${new URL('/api/v1/search', MCP_URL)}?q=weather+forecast+vienna
  Whole questions in German or English. Optional: type (api, data-service, project), auth (none, api-key, registration), limit.
  "match": "weak" means nothing fits well, "missing" lists the words that were not found. "matching_datasets" are single datasets at data.gv.at with link and licence; the MCP tool search_resources finds more of them.` : '';
  return `# ${config.title}

> Catalog of APIs, open data services and projects related to Austria, maintained automatically and checked daily. Texts are German.
> Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Automatisch gepflegt und täglich geprüft.

## How to use it
${ask}
- Municipalities and Vienna districts with official code, coordinates, population: ${SITE_URL}/api/v1/orte.csv${MCP_URL ? ` or one place: GET ${new URL('/api/v1/ort', MCP_URL)}?q=Graz` : ''}
- What data exists about one municipality, with ready-made calls and questions: ${SITE_URL}/api/v1/orte/{code}.json, for people ${SITE_URL}/ort/{name}/
- One entry with address pattern, access, licence, contents and, for many APIs, tested calls with pitfalls: ${SITE_URL}/api/v1/entries/{id}.json
- Short guide in Markdown (tested calls, parameters, pitfalls, licence): ${SITE_URL}/e/{id}/anleitung.md, for ${items.filter((e) => e.calls).map((e) => e.id).join(', ')}
- Everything at once: ${SITE_URL}/api/v1/catalog.json (about 1 MB, too large for most contexts; prefer the search). Schema: ${SITE_URL}/api/v1/schema.json
- Licence: texts and evaluations of this catalog are CC BY 4.0, credit "Agent Hub Austria, agenthub.at". The sources keep their own licences, see each entry.
- All ${num(items.reduce((n, e) => n + e.resources.length, 0))} endpoints, map layers and datasets of the sources: ${SITE_URL}/api/v1/resources.json${snapshots.length ? `
- All ${num(snapshots[0].rows)} datasets at data.gv.at as one Parquet file for SQL (DuckDB, pandas), one row each with publisher, municipality code gkz, dates, licence and links: ${SITE_URL}/api/v1/datensaetze.parquet. It lists what exists, not the data itself. Columns: ${COLUMNS.map(([name]) => name).join(', ')}. Weekly snapshots: ${SITE_URL}/api/v1/datensaetze.json` : ''}

## APIs and data services

${sources.map(line).join('\n')}

## Building blocks

Open source, free licence, changed within the last year. A package name is only given if PyPI or npm attest that it was built from this repository, otherwise the command points at the repository itself. As JSON: ${SITE_URL}/api/v1/bausteine.json

${blocks.map(block).join('\n')}

## Applications

${full ? projects.map(line).join('\n') : `${num(projects.length)} applications that build on these sources are listed in ${SITE_URL}/llms-full.txt`}
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const loaded = loadEntries();
  const problems = catalogErrors(loaded);
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

  const samples = readJson(join(CATALOG, 'samples.json'), {});
  const { osm, status: osmStatus } = loadOsm();
  const recipes = loadRecipes();
  const recipeStatus = readJson(join(CATALOG, 'recipe-status.json'), {});
  const all = assemble(loaded.map((l) => l.entry), readJson(join(CATALOG, 'status.json'), {}), readJson(join(CATALOG, 'metrics.json'), {}), readJson(BLOCKS_FILE, {}));
  const items = all.filter((e) => !e.status.archived);
  const byId = new Map(all.map((e) => [e.id, e]));
  for (const e of items) {
    e.builds_on = (e.builds_on ?? []).filter((id) => !byId.get(id).status.archived);
    e.used_by = e.used_by.filter((id) => !byId.get(id).status.archived);
  }

  for (const e of all) {
    const details = readJson(join(CATALOG, 'details', `${e.id}.json`), null);
    e.resources = details?.resources ?? [];
    e.resource_count = e.resources.length;
    if (details) e.resources_fetched = details.fetched;
    delete e.describe;
    e.osm = osmOf(e.id, osm, osmStatus);
    if (e.api?.test && samples[e.id]?.url === e.api.test) e.sample = samples[e.id];
    if (recipes[e.id]) {
      e.calls = publishedCalls(recipes[e.id], recipeStatus[e.id]);
      e.pitfalls = recipes[e.id].pitfalls ?? [];
    }
  }

  const changeLog = readChanges();
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(join(DIST, 'assets'), { recursive: true });
  for (const name of readdirSync(join(ROOT, 'site'))) writeFileSync(join(DIST, 'assets', name), assetText(name));
  writeFileSync(join(DIST, 'assets', 'nacht.svg'), assetText('nacht.svg'));
  cpSync(join(ROOT, 'node_modules', '@fontsource-variable', 'ibm-plex-sans', 'files', 'ibm-plex-sans-latin-wght-normal.woff2'), join(DIST, 'assets', 'plex.woff2'));
  cpSync(join(ROOT, 'node_modules', '@fontsource-variable', 'ibm-plex-sans', 'LICENSE'), join(DIST, 'assets', 'plex-LICENSE.txt'));

  writeFileSync(join(DIST, '.nojekyll'), '');
  previews = renderPreviews(previewSvgs({ examples: readJson(join(CATALOG, 'beispiele.json')), count: items.length, map: assetText('nacht.svg') }));
  mkdirSync(join(DIST, 'vorschau'), { recursive: true });
  for (const [id, p] of Object.entries(previews)) {
    p.version = hash(p.png);
    writeFileSync(join(DIST, 'vorschau', `${id}.png`), p.png);
  }
  const orte = readJson(join(CATALOG, 'orte.json'));
  const slugs = placeSlugs(orte.places);
  const findPlace = placeFinder(orte.places);
  for (const e of items) {
    mkdirSync(join(DIST, 'e', e.id), { recursive: true });
    const town = placeOf(e, orte.places);
    writeFileSync(join(DIST, 'e', e.id, 'index.html'), entryPage(e, byId, items, changeLog, town && { name: town.name, slug: slugs.get(town.code) }, (name) => slugs.get(findPlace(name))));
    if (e.calls) writeFileSync(join(DIST, 'e', e.id, 'anleitung.md'), guideMarkdown(e, `${SITE_URL}/e/${e.id}/`));
    writeJson(join(DIST, 'api', 'v1', 'entries', `${e.id}.json`), e);
  }
  const slim = items.map(({ resources, sample, ...rest }) => rest);
  writeJson(join(DIST, 'api', 'v1', 'catalog.json'), { generated: new Date().toISOString(), count: items.length, entries: slim });
  // Compact index of every endpoint, layer and dataset: [entry id, kind, name, title].
  const index = items.flatMap((e) => e.resources.map((r) => [e.id, r.kind, r.name ?? '', r.title ?? '', r.count ?? 0]));
  writeFileSync(join(DIST, 'api', 'v1', 'resources.json'), JSON.stringify({ generated: new Date().toISOString(), count: index.length, fields: ['entry', 'kind', 'name', 'title', 'count'], resources: index }));
  // Words of all entries and resources, looked up by the MCP server and /api/v1/search.
  writeFileSync(join(DIST, 'api', 'v1', 'search-index.json'), JSON.stringify({ generated: new Date().toISOString(), index: buildIndex(items, index, PLACES) }));
  // The same for the datasets of data.gv.at, plus one line per dataset with title, licence and links.
  const searchList = loadSearchList();
  const single = buildDatasets(searchList, index, PLACES);
  writeFileSync(join(DIST, 'api', 'v1', 'datensatzsuche.json'), JSON.stringify(single.index));
  writeFileSync(join(DIST, 'api', 'v1', 'datensatzsuche.ndjson'), single.lines);
  cpSync(join(CATALOG, 'schema.json'), join(DIST, 'api', 'v1', 'schema.json'));
  const placeInfo = readJson(join(CATALOG, 'gemeinde-daten.json'));
  orte.site = SITE_URL;
  orte.places = orte.places.map((p) => ({ ...p, slug: slugs.get(p.code), datasets: placeInfo.places[p.code]?.total }));
  writeFileSync(join(DIST, 'api', 'v1', 'orte.json'), JSON.stringify({ source: PLACE_CREDIT, ...orte }));
  writeFileSync(join(DIST, 'api', 'v1', 'orte.csv'), placesCsv(orte));
  writeFileSync(join(DIST, 'api', 'v1', 'ortsnamen.json'), JSON.stringify(orte.places.map((p) => [p.name, p.slug, p.code[0] === '9' ? 'Wien' : `${p.district}, ${p.state}`, p.population])));
  const h = { page, sub, section, codeBox, LINKS, esc, icon, asset, dateDe, viewAt, config };
  const definitions = loadPlaceData();
  const ready = loadFigures(orte);
  const entryNames = new Map(items.map((e) => [e.id, e.name]));
  mkdirSync(join(DIST, 'api', 'v1', 'orte'), { recursive: true });
  for (const p of orte.places) {
    const d = placeData(p, { orte, data: placeInfo, definitions, slugs, items, ready });
    writeFileSync(join(DIST, 'api', 'v1', 'orte', `${p.code}.json`), JSON.stringify(d));
    mkdirSync(join(DIST, 'ort', p.slug), { recursive: true });
    writeFileSync(join(DIST, 'ort', p.slug, 'index.html'), placePage(d, { h, definitions, names: entryNames, twins: orte.places.filter((o) => o.name === p.name).length > 1, viennaSlug: slugs.get('90001') }));
  }
  writeFileSync(join(DIST, 'ort', 'index.html'), placeIndex(orte.places, slugs, { h }));
  const examples = readJson(join(CATALOG, 'beispiele.json'));
  writeJson(join(DIST, 'api', 'v1', 'beispiele.json'), examples);
  mkdirSync(join(DIST, 'beispiele'), { recursive: true });
  const code = (id) => readFileSync(join(ROOT, 'beispiele', `${id}.py`), 'utf8');
  const prompt = (gkz, question) => placeData(orte.places.find((p) => p.code === gkz), { orte, data: placeInfo, definitions, slugs, items, ready }).questions.find((q) => q.question === question).prompt;
  const examplesShown = [...examplePages({ h, examples, code, prompt, siteUrl: SITE_URL }),
    { id: 'trinkbrunnen', title: 'Trinkbrunnen je Einwohner in Wien', short: 'Karten der Stadt Wien mit den Einwohnerzahlen der Statistik Austria verbunden.', html: examplePage(examples.trinkbrunnen, code('trinkbrunnen')) }];
  for (const e of examplesShown) {
    writeFileSync(join(DIST, 'beispiele', `${e.id}.py`), code(e.id));
    mkdirSync(join(DIST, 'beispiele', e.id), { recursive: true });
    writeFileSync(join(DIST, 'beispiele', e.id, 'index.html'), e.html);
  }
  writeFileSync(join(DIST, 'beispiele', 'index.html'), exampleIndex(examplesShown, { h }));
  // The files themselves are on GitHub. This address always leads to the newest one.
  const snapshots = loadSnapshots();
  if (snapshots.length) {
    writeJson(join(DIST, 'api', 'v1', 'datensaetze.json'), snapshots);
    writeFileSync(join(DIST, '_redirects'), `/api/v1/datensaetze.parquet ${snapshots[0].url} 302\n`);
  }
  mkdirSync(join(DIST, 'bausteine'), { recursive: true });
  writeFileSync(join(DIST, 'bausteine', 'index.html'), blocksPage(items, byId, h));
  writeJson(join(DIST, 'api', 'v1', 'bausteine.json'), items.filter((e) => e.reuse).map((e) => ({ id: e.id, name: e.name, summary: e.summary, builds_on: e.builds_on, ...e.reuse })));
  writeFileSync(join(DIST, 'llms.txt'), llmsTxt(items, false, snapshots));
  writeFileSync(join(DIST, 'llms-full.txt'), llmsTxt(items, true, snapshots));
  writeFileSync(join(DIST, 'api', 'v1', 'atlas.json'), JSON.stringify(atlasData(items)));
  writeFileSync(join(DIST, 'api', 'v1', 'lights.json'), JSON.stringify(lightsData()));
  writeFileSync(join(DIST, 'index.html'), indexPage(items, index.length));
  const visible = new Set(items.map((e) => e.id));
  const events = changeLog.events.filter((ev) => visible.has(ev.entry));
  writeJson(join(DIST, 'api', 'v1', 'changes.json'), { since: changeLog.since, events });
  writeFileSync(join(DIST, 'aenderungen.xml'), atomFeed({ id: `${SITE_URL}/aenderungen.xml`, title: `Änderungen an den Quellen | ${config.title}`, link: `${SITE_URL}/aenderungen/`, events, byId }));
  mkdirSync(join(DIST, 'feeds'), { recursive: true });
  for (const e of items) {
    const watched = watchedFor(e, byId);
    if (!watched.length) continue;
    writeFileSync(join(DIST, 'feeds', `${e.id}.xml`), atomFeed({ id: `${SITE_URL}/feeds/${e.id}.xml`, title: `Änderungen an den Quellen von ${e.name}`, link: `${SITE_URL}/e/${e.id}/#aenderungen`, events: events.filter((ev) => watched.includes(ev.entry)), byId }));
  }
  mkdirSync(join(DIST, 'badge'), { recursive: true });
  for (const e of items) if (projectsUsing(e, byId)) writeFileSync(join(DIST, 'badge', `${e.id}.svg`), badgeSvg(projectsUsing(e, byId)));
  const lifespan = survival(readJson(join(CATALOG, 'imported.json'), {}), readJson(join(CATALOG, 'status.json'), {}), new Set(all.map((e) => e.id)), new Map(all.map((e) => [e.id, e.name])));
  writeJson(join(DIST, 'api', 'v1', 'lebensdauer.json'), { generated: new Date().toISOString(), ...lifespan });
  const deadLinks = readJson(join(CATALOG, 'links.json'));
  writeJson(join(DIST, 'api', 'v1', 'tote-links.json'), deadLinks);
  for (const [dir, html] of [['entwickler', developersPage(items, index.length, snapshots, searchList.datasets.length)], ['ueber', aboutPage(items)], ['einstieg', introPage({ h, items, mcpUrl: MCP_URL })], ['lebensdauer', lifespanPage(lifespan)], ['tote-links', deadLinksPage(deadLinks)], ['aenderungen', changesPage(items, byId, events, changeLog.since)]]) {
    mkdirSync(join(DIST, dir), { recursive: true });
    writeFileSync(join(DIST, dir, 'index.html'), html);
  }
  mkdirSync(join(DIST, 'atlas'), { recursive: true });
  writeFileSync(join(DIST, 'atlas', 'index.html'), atlasPage(items, index.length));
  // This page is served at any address, so everything on it needs a path from the top.
  const top = `${new URL(SITE_URL).pathname.replace(/\/$/, '')}/`;
  writeFileSync(join(DIST, '404.html'), page({
    title: `Nicht gefunden | ${config.title}`,
    description: 'Diese Seite gibt es nicht.',
    root: top,
    bodyClass: 'lost',
    body: sub({
      root: top,
      title: 'Hier ist das Licht ausgegangen',
      lede: 'Diese Seite gibt es nicht. Vielleicht wurde der Eintrag archiviert, weil seine Adresse 30 Tage lang nicht erreichbar war.',
      links: LINKS([['Zum Katalog', `${top}#katalog`], ['Zur Karte', `${top}atlas/`]]),
      view: { ...viewOf({ place: 'Linz' }), zoom: 2.2, label: 'nicht gefunden' },
      body: '',
    }),
  }));
  if (config.owner) for (const { id, html } of legalPages({ h, owner: config.owner })) {
    mkdirSync(join(DIST, id), { recursive: true });
    writeFileSync(join(DIST, id, 'index.html'), html);
  }
  addCanonical(DIST, SITE_URL);
  writeFileSync(join(DIST, 'sitemap.xml'), sitemap(SITE_URL, readdirSync(DIST, { recursive: true }).filter((f) => f === 'index.html' || f.endsWith('/index.html')).sort()));
  writeFileSync(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  console.log(`${items.length} Einträge mit ${index.length} Inhalten gebaut${all.length > items.length ? `, ${all.length - items.length} archiviert` : ''}.`);
}
