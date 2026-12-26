import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { CATALOG, ROOT, readJson, loadEntries, catalogErrors, apiErrors, isPublicHttpsUrl, slugify, mergeSubmissions } from '../scripts/lib.mjs';
import { classify, nextState } from '../scripts/check.mjs';
import { gate, draftEntry, parseDraft, proveApi, afterFailure, ServiceError, modelServiceFault, modelTarget } from '../scripts/enrich.mjs';
import { excerpt } from '../scripts/samples.mjs';
import { extractUrl, decide } from '../scripts/submit.mjs';
import { assemble, score, themeOf, locate, fateOf, survival, badgeSvg, nightSvg, viewOf, canonical } from '../scripts/build.mjs';
import { diffDetails, recordChange, complete } from '../scripts/changes.mjs';
import worker, { handleRpc, searchCatalog } from '../mcp/worker.mjs';
import { buildIndex } from '../mcp/search.mjs';
import { toEntry, dueForCheck, facts } from '../scripts/import-apps.mjs';
import { parseOpenApi, parseWfs, parseWms, parseWmts, parseDataGvAt, clean, normalizePublisher, mergePublishers, publisherResources } from '../scripts/describe.mjs';

const entries = loadEntries().map((l) => l.entry);

test('catalog is valid', () => {
  assert.deepEqual(catalogErrors(loadEntries()), []);
  assert.ok(entries.length > 10);
});

test('only public https addresses pass', () => {
  assert.ok(isPublicHttpsUrl('https://www.data.gv.at/'));
  for (const bad of ['http://data.gv.at', 'https://localhost/x', 'https://10.0.0.1/', 'https://[::1]/', 'https://user:pw@example.at/', 'https://intranet/', 'javascript:alert(1)']) {
    assert.equal(isPublicHttpsUrl(bad), false, bad);
  }
});

test('slugify handles umlauts', () => {
  assert.equal(slugify('Öffi-Äpp für Graz!'), 'oeffi-aepp-fuer-graz');
});

test('health classification and archiving', () => {
  assert.equal(classify(200), 'live');
  assert.equal(classify(403), 'blocked');
  assert.equal(classify(404), 'degraded');
  assert.equal(classify(503), 'down');
  const first = nextState(undefined, { status: 'down', http: 0, ms: 1 }, '2026-01-01T00:00:00Z');
  assert.equal(first.archived, false);
  const later = nextState(first, { status: 'down', http: 0, ms: 1 }, '2026-02-05T00:00:00Z');
  assert.equal(later.archived, true);
  const back = nextState(later, { status: 'live', http: 200, ms: 1 }, '2026-02-06T00:00:00Z');
  assert.equal(back.archived, undefined);
  assert.equal(back.down_since, undefined);
});

const source = {
  text: 'Repository: someone/linz-tool\nDescription: Abfahrten der Linz AG Linien\nUses data from data.gv.at.',
  home: 'https://github.com/someone/linz-tool', repo: 'https://github.com/someone/linz-tool', owner: 'someone',
};
const draft = {
  name: 'Linz Tool', type: 'project', summary: 'Zeigt Abfahrten der Linz AG Linien an. Nützlich für eigene Abfahrtsmonitore.',
  provider_name: 'someone', provider_level: 'community', commercial: false, ai: false, auth: 'none', license: 'MIT',
  formats: [], region: 'Linz', tags: ['öffi', 'linz'], builds_on: ['data-gv-at', 'ris-ogd'], docs: 'https://evil.example/x',
  spec: null, austria_evidence: 'Linz AG Linien',
};
const existing = new Map([['data-gv-at', 'data.gv.at'], ['ris-ogd', 'ris.bka.gv.at']]);

test('gate accepts a supported draft and strips what it cannot verify', () => {
  const { entry, reject } = gate(draft, source, { source: 'github' }, existing);
  assert.equal(reject, undefined);
  assert.equal(entry.id, 'linz-tool');
  assert.equal(entry.urls.docs, undefined, 'foreign docs link is dropped');
  assert.deepEqual(entry.builds_on, ['data-gv-at'], 'only dependencies named in the source are kept');
  assert.equal(entry.provenance.generated, 'llm');
});

test('gate rejects missing Austria evidence, invented evidence, links in text and duplicates', () => {
  const reason = (d, s = source, ex = existing) => gate(d, s, { source: 'github' }, ex).reject;
  assert.match(reason({ ...draft, austria_evidence: 'made in Austria' }), /Österreich-Bezug/);
  assert.match(reason({ ...draft, austria_evidence: 'Abfahrten' }), /Österreich-Bezug/);
  assert.match(reason({ ...draft, summary: 'Siehe https://evil.example für mehr. Ganz toll.' }), /Links/);
  assert.match(reason({ reject: 'kein Bezug' }), /Modell/);
  assert.match(reason(draft, { ...source, fork: true }), /Fork/);
  assert.match(reason(draft, source, new Map([...existing, ['linz-tool', 'x'], ['linz-tool-someone', 'y']])), /existiert/);
  assert.match(reason({ ...draft, type: 'nonsense' }), /Schema/);
});

test('an API must say how to call it and where that is known from', () => {
  const api = { type: 'api', urls: { home: 'https://example.at/' } };
  assert.equal(apiErrors(api).length, 3);
  assert.equal(apiErrors({ ...api, api: { test: 'https://example.at/v1', evidence: { kind: 'response' } } }).length, 1, 'missing documentation must be stated');
  assert.deepEqual(apiErrors({ ...api, api: { test: 'https://example.at/v1', docs_note: 'Keine Doku gefunden', evidence: { kind: 'response' } } }), []);
  assert.deepEqual(apiErrors({ ...api, urls: { ...api.urls, docs: 'https://example.at/docs' }, api: { evidence: { kind: 'official' } } }), []);
});

test('a new API needs documentation or a working call, both from its own source', async () => {
  const site = { text: 'API: https://api.linz-tool.at/v1/stops und https://evil.example/v1. Linz AG Linien', home: 'https://www.linz-tool.at/' };
  const make = (extra) => gate({ ...draft, type: 'api', docs: null, ...extra }, site, { source: 'submission' }, existing);
  const { entry } = make({ test_url: 'https://api.linz-tool.at/v1/stops', endpoint: 'https://evil.example/v1' });
  assert.equal(entry.api.test, 'https://api.linz-tool.at/v1/stops');
  assert.equal(entry.api.endpoint, undefined, 'foreign host is dropped');
  assert.ok((await proveApi(structuredClone(entry), async () => ({ text: '{}' }))).entry);
  assert.match((await proveApi(structuredClone(entry), async () => null)).reject, /ohne Dokumentation/);
  assert.match(make({ test_url: 'https://api.linz-tool.at/v2/invented' }).reject, /api/);
  const documented = structuredClone(entry);
  documented.urls.docs = 'https://www.linz-tool.at/docs';
  assert.equal((await proveApi(documented, async () => null)).entry.api.test, undefined, 'a dead test call is not shown');
});

test('answer excerpts are short, readable and never a web page', () => {
  assert.equal(excerpt('<!DOCTYPE html><html></html>'), null);
  assert.equal(excerpt(''), null);
  assert.deepEqual(excerpt('{"a":1}'), { format: 'JSON', text: '{\n  "a": 1\n}', cut: false });
  assert.equal(excerpt('<a><b>1</b></a>').format, 'XML');
  const long = excerpt(JSON.stringify(Array.from({ length: 500 }, (_, i) => i)));
  assert.ok(long.cut && long.text.split('\n').length <= 24);
  assert.ok(excerpt('x'.repeat(500)).cut);
  const area = excerpt('{"coordinates":[[1,2],[3,4]],"name":"Linz"}');
  assert.ok(area.cut && area.text.includes('Linz') && !area.text.includes('3'));
});

test('submission takes exactly one public https URL from untrusted text', () => {
  assert.equal(extractUrl('### Adresse\n\nhttps://github.com/a/b.\n\n$(rm -rf /)'), 'https://github.com/a/b');
  assert.equal(extractUrl('http://example.at only'), null);
  assert.equal(extractUrl('https://127.0.0.1/admin'), null);
  assert.equal(extractUrl(undefined), null);
});

test('score rewards availability and dependents', () => {
  const e = entries[0];
  assert.ok(score(e, 'live', null, 0) > score(e, 'unverified', null, 0));
  assert.ok(score(e, 'live', null, 2) > score(e, 'live', null, 0));
  assert.ok(score(e, 'live', null, 200) > score(e, 'live', null, 20));
  assert.ok(score(e, 'live', null, 5000) <= 100);
  assert.equal(score(e, 'down', null, 50), 0);
  const bare = { type: 'project', urls: { home: 'https://example.at' }, access: { auth: 'unknown' } };
  assert.ok(score({ ...bare, since: new Date().getFullYear() }, 'live', null, 0) > score({ ...bare, since: 2013 }, 'live', null, 0));
  assert.ok(score({ ...bare, urls: { ...bare.urls, docs: 'https://example.at/docs' } }, 'live', null, 0) > score(bare, 'live', null, 0));
});

const assembled = assemble(entries, {}, {});
const resources = assembled.flatMap((e) => (readJson(join(CATALOG, 'details', `${e.id}.json`), {}).resources ?? []).map((r) => [e.id, r.kind, r.name ?? '', r.title ?? '']));
const index = buildIndex(assembled, resources, readJson(join(ROOT, 'geo', 'places.json')));
const served = { entries: async () => assembled, resources: async () => resources, index: async () => index };

test('assemble links dependencies in both directions', () => {
  const byId = new Map(assembled.map((e) => [e.id, e]));
  assert.ok(byId.get('statistik-austria-ogd').used_by.includes('statcuber'));
  assert.ok(byId.get('data-gv-at').used_by.includes('datagvat-mcp'));
});

test('MCP: initialize, tools/list, search, get_entry, errors', async () => {
  const get = served;
  const init = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, get);
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(await handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, get), null);
  const list = await handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, get);
  assert.deepEqual(list.result.tools.map((t) => t.name).slice(0, 4), ['search_catalog', 'search_resources', 'get_entry', 'list_related']);

  const call = async (name, args) => handleRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }, get);
  const found = JSON.parse((await call('search_catalog', { query: 'wetter' })).result.content[0].text).results;
  assert.ok(found.some((e) => e.id === 'geosphere-data-hub'));
  const one = JSON.parse((await call('get_entry', { id: 'ris-ogd' })).result.content[0].text);
  assert.equal(one.name, 'RIS OGD API');
  const related = JSON.parse((await call('list_related', { id: 'statistik-austria-ogd' })).result.content[0].text);
  assert.ok(related.used_by.some((e) => e.id === 'statistik-austria-mcp'));
  assert.equal((await call('get_entry', { id: 'nope' })).result.isError, true);
  assert.equal((await handleRpc({ jsonrpc: '2.0', id: 4, method: 'nope' }, get)).error.code, -32601);
  assert.ok(searchCatalog(index, resources, { ai_only: true }).results.every((e) => assembled.find((a) => a.id === e.id).ai));
});

test('MCP worker speaks HTTP', async () => {
  assert.equal((await worker.fetch(new Request('https://x/mcp'), {})).status, 405);
  assert.equal((await worker.fetch(new Request('https://x/mcp', { method: 'POST', body: '{' }), {})).status, 400);
  const res = await worker.fetch(new Request('https://x/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }), {});
  assert.deepEqual(await res.json(), { jsonrpc: '2.0', id: 1, result: {} });
  const note = await worker.fetch(new Request('https://x/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }), {});
  assert.equal(note.status, 202);
});

test('MCP worker serves the site from assets and reads the catalog from them', async () => {
  const asked = [];
  const ASSETS = {
    async fetch(req) {
      const path = new URL(req.url).pathname;
      asked.push(path);
      if (path === '/api/v1/search-index.json') return Response.json({ index: buildIndex([{ id: 'a', name: 'Wetter API', type: 'api', summary: 'x', provider: { name: 'p' }, tags: [], urls: { home: 'h' }, access: { auth: 'none' }, status: { state: 'live' }, score: 1, land: 'AT' }], [['a', 'dataset', 'n', 'Regenmengen']], {}) });
      if (path === '/api/v1/resources.json') return Response.json({ resources: [['a', 'dataset', 'n', 'Regenmengen']] });
      return new Response('page', { status: path === '/' ? 200 : 404 });
    },
  };
  assert.equal(await (await worker.fetch(new Request('https://x/'), { ASSETS })).text(), 'page');
  const res = await worker.fetch(new Request('https://x/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_catalog', arguments: { query: 'wetter' } } }) }), { ASSETS });
  assert.equal(JSON.parse((await res.json()).result.content[0].text).results[0].id, 'a');
  assert.deepEqual(asked.slice(0, 3), ['/', '/api/v1/search-index.json', '/api/v1/resources.json']);
  assert.deepEqual(asked.slice(3), ['/api/v1/datensatzsuche.json', '/api/v1/datensatzsuche.ndjson'], 'missing dataset files do not break the search');
  const plain = await (await worker.fetch(new Request('https://x/api/v1/search?q=rain&auth=none'), { ASSETS })).json();
  assert.deepEqual([plain.query, plain.results[0].id, plain.results[0].matching_resources], ['rain', 'a', ['Regenmengen']]);
  assert.equal((await worker.fetch(new Request('https://x/api/v1/search', { method: 'POST' }), { ASSETS })).status, 405);
  assert.equal((await worker.fetch(new Request('https://x/'), {})).status, 404);
});

test('describe: OpenAPI endpoints with parameters', () => {
  const found = parseOpenApi({ paths: { '/datasets': { get: { summary: 'List <b>datasets</b>', parameters: [{ name: 'type' }, { name: 'mode' }] } }, '/x': 'broken', '/y': { post: { description: 'Create' } } } });
  assert.deepEqual(found, [
    { kind: 'endpoint', name: 'GET /datasets', title: 'List datasets', description: 'Parameter: type, mode' },
    { kind: 'endpoint', name: 'POST /y', description: 'Create' },
  ]);
});

test('describe: WFS, WMS and WMTS layers', () => {
  const wfs = '<wfs:WFS_Capabilities xmlns:wfs="w"><wfs:FeatureTypeList><wfs:FeatureType><wfs:Name>HVD:Schulen</wfs:Name><wfs:Title>Schulen Punkte</wfs:Title><ows:Abstract xmlns:ows="o">Alle  Schulen</ows:Abstract></wfs:FeatureType></wfs:FeatureTypeList></wfs:WFS_Capabilities>';
  assert.deepEqual(parseWfs(wfs), [{ kind: 'layer', name: 'HVD:Schulen', title: 'Schulen Punkte', description: 'Alle Schulen' }]);
  const wms = '<WMS_Capabilities><Capability><Layer><Title>Root</Title><Layer><Name>1</Name><Title>Almen</Title><Layer><Name>2</Name><Title>Naturdenkmäler</Title></Layer></Layer></Layer></Capability></WMS_Capabilities>';
  assert.deepEqual(parseWms(wms).map((l) => l.title), ['Almen', 'Naturdenkmäler']);
  const wmts = '<Capabilities><Contents><Layer><ows:Title xmlns:ows="o">Geoland Basemap</ows:Title><ows:Identifier xmlns:ows="o">geolandbasemap</ows:Identifier></Layer></Contents></Capabilities>';
  assert.deepEqual(parseWmts(wmts), [{ kind: 'layer', name: 'geolandbasemap', title: 'Geoland Basemap' }]);
});

test('describe: data.gv.at datasets, with untrusted fields cleaned', () => {
  const body = { result: { count: 2, results: [
    { id: 'a5a6ebcd-122d', title: { de: 'Rechnungsabschluss 2023' }, description: { de: '<script>x</script>Einnahmen' }, modified: '2025-09-10T08:00:00Z', distributions: [{ format: { label: 'CSV' } }, { format: { id: 'CSV' } }] },
    { id: 'bad id/../x', title: 'Ohne Sprache' },
  ] } };
  assert.deepEqual(parseDataGvAt(body), [
    { kind: 'dataset', name: 'a5a6ebcd-122d', title: 'Rechnungsabschluss 2023', description: 'x Einnahmen', url: 'https://www.data.gv.at/datasets/a5a6ebcd-122d', updated: '2025-09-10', formats: ['CSV'] },
    { kind: 'dataset', name: 'bad id/../x', title: 'Ohne Sprache' },
  ]);
  assert.equal(clean({ a: 1 }), '');
  assert.equal(clean('x'.repeat(400)).length, 300);
});

test('MCP: search_resources', async () => {
  const call = async (args) => (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_resources', arguments: args } }, served)).result;
  const list = async (args) => JSON.parse((await call(args)).content[0].text).results;
  const zoning = await list({ query: 'Flächenwidmung Linz', limit: 3 });
  assert.equal(zoning[0].entry_id, 'doris-geodienste');
  assert.match(zoning[0].title, /Flächenwidmung/);
  assert.equal((await list({ query: 'drinking fountains', limit: 1 }))[0].title, 'Trinkbrunnen');
  assert.ok((await list({ query: 'rechnungsabschluss', entry_id: 'engerwitzdorf-open-data' })).every((r) => r.entry_id === 'engerwitzdorf-open-data'));
  assert.equal((await call({ query: ' ' })).isError, true);
  assert.equal((await call({ query: 'x', entry_id: 'nope' })).isError, true);
});

test('themes and regions are derived from tags and region text', () => {
  assert.equal(themeOf(['öffi', 'wien']), 'mobilitaet');
  assert.equal(themeOf(['mcp', 'recht']), 'recht');
  assert.equal(themeOf(['irgendwas']), 'weiteres');
  assert.deepEqual(locate('Engerwitzdorf'), { land: 'Oberösterreich', place: 'Engerwitzdorf' });
  assert.deepEqual(locate('Mars'), { land: 'AT' });
  assert.ok(assembled.every((e) => e.theme && e.land));
});

test('import: a registered application becomes an entry, with its sources linked', () => {
  const taken = { ids: new Set(['data-gv-at', 'linz-open-data', 'wien-ogd']), addresses: new Set(['https://schon-da.at']) };
  const app = {
    id: '724e3359-8fb5', title: { de: 'Linzer PolitikDashboard' }, endpoint_url: ['https://linz.politikdashboard.at/'], publisher: ['Stadt Linz', 'Unbekannt'],
    description: { de: 'Bereitet <b>Sitzungsprotokolle</b> auf, siehe https://example.org/x und www.example.org. Mit KI durchsuchbar.' },
    themes: ['GOVE'], application_type: ['web-app', 'unbekannt'],
  };
  const { entry } = toEntry(app, taken);
  assert.ok(!('commercial' in entry), 'nobody has checked that');
  assert.equal(entry.id, 'linzer-politikdashboard');
  assert.deepEqual(entry.builds_on, ['linz-open-data']);
  assert.equal(entry.region, 'Linz');
  assert.deepEqual(entry.tags, ['verwaltung', 'web-app']);
  assert.equal(entry.ai, true);
  assert.ok(!/https?:|www\.|</.test(entry.summary));
  assert.equal(entry.urls.docs, 'https://www.data.gv.at/applications/724e3359-8fb5');
  assert.equal(entry.provenance.source, 'datagvat');

  const skip = (changes) => toEntry({ ...app, ...changes }, taken).skip;
  assert.match(skip({ endpoint_url: ['ftp://unsicher.at'] }), /https/);
  assert.match(skip({ endpoint_url: ['https://www.data.gv.at/wp-content/uploads/x.pdf'] }), /eigener Auftritt/);
  assert.match(skip({ endpoint_url: ['https://schon-da.at/'] }), /bereits/);
  assert.match(skip({ id: '../x' }), /Kennung/);
  assert.match(skip({ title: '' }), /Titel/);
  assert.deepEqual(toEntry({ ...app, publisher: ['Unbekannt'], description: '' }, taken).entry.builds_on, ['data-gv-at']);
  assert.match(skip({ endpoint_url: ['https://twitter.com/BGBl_Bot'] }), /Social-Media/);
  const upgraded = toEntry({ ...app, endpoint_url: ['http://alt.example.at/karte'], description: 'Ein Bot, siehe @[BGBl\\_Bot](https://x.example/y), **fett** und mehr Text dazu.' }, taken).entry;
  assert.equal(upgraded.urls.home, 'https://alt.example.at/karte');
  assert.equal(upgraded.summary, 'Ein Bot, siehe @BGBl_Bot, fett und mehr Text dazu.');
  const onGithub = toEntry({ ...app, endpoint_url: ['https://github.com/jemand/projekt/'] }, taken).entry;
  assert.equal(onGithub.urls.repo, 'https://github.com/jemand/projekt');
  assert.equal(onGithub.provider.name, 'auf data.gv.at gemeldet');
});

test('publishers: spellings are merged and placed on a level of government', () => {
  assert.deepEqual(normalizePublisher('Land Steiermark, Hofgasse 15, 8011 Graz'), { name: 'Land Steiermark', level: 'land', land: 'Steiermark' });
  assert.equal(normalizePublisher('Land Vorarlberg (IFG), ').name, 'Land Vorarlberg');
  assert.equal(normalizePublisher('Magistrat der Landeshauptstadt Linz, Hauptstraße 1-5, 4041 Linz').name, 'Linz');
  const galli = normalizePublisher('Stadtgemeinde Gallneukirchen');
  assert.deepEqual([galli.name, galli.level, galli.land, galli.place], ['Gallneukirchen', 'gemeinde', 'Oberösterreich', 'Gallneukirchen']);
  assert.equal(normalizePublisher('Stadt Graz - Stadtbaudirektion').name, 'Graz');
  assert.equal(normalizePublisher('Stadt Graz Bürger:innenamt').name, 'Graz');
  assert.equal(normalizePublisher('Stadt St.Pölten').name, 'St. Pölten');
  assert.equal(normalizePublisher('Stadtgemeinde Saalfelden').name, 'Saalfelden am Steinernen Meer');
  assert.equal(normalizePublisher('Hohenems').level, 'gemeinde');
  assert.equal(normalizePublisher('Bezirkshauptmannschaft Gänserndorf, Schönkirchner Straße 1').place, 'BH Gänserndorf');
  assert.equal(normalizePublisher('Bundesministerium für Finanzen').level, 'bund');
  assert.equal(normalizePublisher('Nationalparks Austria').level, 'weitere');
  assert.equal(normalizePublisher('Wirtschaftskammer Österreich').level, 'weitere');
  assert.equal(normalizePublisher('Gemeinde Nirgendwo im Nichts').land, undefined);
  assert.equal(normalizePublisher(''), null);

  const merged = mergePublishers([{ id: 'Land Steiermark, Hofgasse 15, 8011 Graz', count: 491 }, { id: 'Land Steiermark', count: 204 }, { id: 'Gemeinde Engerwitzdorf', count: 562 }, { id: 'Engerwitzdorf', count: 23 }, { id: 'Stadtgemeinde Gallneukirchen', count: 66 }, { id: 'x', count: 0 }]);
  assert.deepEqual(merged.map((p) => [p.name, p.count]), [['Land Steiermark', 695], ['Engerwitzdorf', 585], ['Gallneukirchen', 66]]);
  const rows = publisherResources(merged, { level: 'gemeinde', land: 'Oberösterreich' });
  assert.deepEqual(rows.map((r) => [r.title, r.count]), [['Engerwitzdorf', 585], ['Gallneukirchen', 66]]);
  assert.equal(rows[1].description, '66 Datensätze auf data.gv.at');
});

test('Meldejahr einer Anwendung wird nur aus plausiblen Datumsangaben gelesen', async () => {
  const { yearOf } = await import('../scripts/import-apps.mjs');
  assert.equal(yearOf({ created: '2014-03-02T10:00:00Z' }), 2014);
  assert.equal(yearOf({ created: 'irgendwann' }), null);
  assert.equal(yearOf({ created: '1970-01-01' }), null);
  assert.equal(yearOf({}), null);
});

test('Atlas-Daten enthalten jeden Eintrag und nur bekannte Verknüpfungen', async () => {
  const { atlasData } = await import('../scripts/build.mjs');
  const items = assemble(loadEntries().map((l) => l.entry), {}, { 'data-gv-at': { created: '2011-05-01T00:00:00Z' } });
  const atlas = atlasData(items);
  assert.equal(atlas.entries.length, items.length);
  const ids = new Set(atlas.entries.map((e) => e.id));
  for (const e of atlas.entries) for (const ref of [...e.builds_on, ...e.used_by]) assert.ok(ids.has(ref), `${e.id} -> ${ref}`);
  for (const place of Object.values(atlas.capitals)) assert.ok(atlas.places[place], place);
  assert.equal(Object.keys(atlas.capitals).length, 9);
  // Every municipality can be clicked and leads to its page.
  assert.ok(atlas.towns.length > 2050);
  assert.equal(new Set(atlas.towns.map((t) => t[5])).size, atlas.towns.length);
  assert.equal(atlas.towns.find((t) => t[0] === 'Engerwitzdorf')[5], 'engerwitzdorf');
  assert.equal(atlas.entries.find((e) => e.id === 'data-gv-at').year, 2011);
});

test('Fehlerseiten mit Status 200 werden am Titel erkannt', async () => {
  const { looksMissing } = await import('../scripts/check.mjs');
  assert.ok(looksMissing('<html><head><title>404 - Seite nicht gefunden</title></head>'));
  assert.ok(looksMissing('<title>Page Not Found | Example</title>'));
  assert.ok(!looksMissing('<title>Budget 2024 der Stadt Wien</title>'));
});

test('Nicht gefundene Seiten werden nach einer Woche archiviert, Ausfälle erst nach 30 Tagen', () => {
  const first = nextState(undefined, { status: 'degraded', http: 404, ms: 1 }, '2026-01-01T00:00:00Z');
  assert.equal(first.archived, false);
  assert.equal(nextState(first, { status: 'degraded', http: 404, ms: 1 }, '2026-01-09T00:00:00Z').archived, true);
  const out = nextState(undefined, { status: 'down', http: 0, ms: 1 }, '2026-01-01T00:00:00Z');
  assert.equal(nextState(out, { status: 'down', http: 0, ms: 1 }, '2026-01-09T00:00:00Z').archived, false);
  assert.equal(nextState(first, { status: 'blocked', http: 403, ms: 1 }, '2026-01-09T00:00:00Z').archived, undefined);
});

test('Störungen bei Schlüssel, Guthaben oder Rate-Limit kosten den Kandidaten keinen Versuch', () => {
  assert.equal(afterFailure({}, new ServiceError('Modell-API antwortet mit HTTP 400: credit balance too low')), 'stop');
  assert.equal(afterFailure({ attempts: 2 }, new ServiceError('GitHub-API antwortet mit HTTP 403')), 'stop');
  assert.equal(afterFailure({}, new Error('Seite nicht erreichbar (HTTP 404)')), 'retry');
  assert.equal(afterFailure({ attempts: 1 }, new Error('Seite nicht erreichbar')), 'retry');
  assert.equal(afterFailure({ attempts: 2 }, new Error('Seite nicht erreichbar')), 'reject');
});

test('Einreichungen kommen vorne in die Warteschlange, ohne Doppelte', () => {
  const queue = [{ url: 'https://github.com/a/b', source: 'github' }];
  const { queue: merged, done } = mergeSubmissions(queue, [
    { url: 'https://example.at/', source: 'submission' },
    { url: 'https://GitHub.com/A/B/', source: 'submission' },
    { url: 'https://example.at', source: 'submission' },
  ]);
  assert.deepEqual(merged.map((c) => c.url), ['https://example.at/', 'https://github.com/a/b']);
  assert.deepEqual(done, [0, 1, 2], 'Doppelte gelten als erledigt');
});

test('Einreichung: bekannte, wartende und abgelehnte Adressen werden erkannt, auch anders geschrieben', () => {
  const state = {
    entries: [{ urls: { home: 'https://im-katalog.at/' } }],
    queue: [{ url: 'https://github.com/x/y' }],
    pending: [{ url: 'https://eingereicht.at' }],
    rejected: { 'https://abgelehnt.at': { reason: 'kein Österreich-Bezug' } },
  };
  assert.match(decide(null, state).reply, /keine gültige/);
  assert.match(decide('https://im-katalog.at', state).reply, /bereits im Katalog/);
  assert.match(decide('https://github.com/X/Y/', state).reply, /Warteschlange/);
  assert.match(decide('https://eingereicht.at/', state).reply, /Warteschlange/);
  assert.match(decide('https://abgelehnt.at/', state).reply, /kein Österreich-Bezug/);
  assert.match(decide('https://neu.at', { ...state, queue: Array(200).fill({ url: 'https://q.at' }) }).reply, /voll/);
  const { candidate } = decide('https://neu.at', state);
  assert.equal(candidate.url, 'https://neu.at');
  assert.equal(candidate.source, 'submission');
});

test('Import: nicht antwortende Adressen werden dreimal im Wochenabstand geprüft, alles andere nur einmal', () => {
  const now = Date.parse('2026-12-21');
  const dead = (date, attempts) => ({ status: 'übersprungen', reason: 'Adresse antwortet nicht', date, ...(attempts ? { attempts } : {}) });
  assert.equal(dueForCheck(undefined, now), true);
  assert.equal(dueForCheck({ status: 'aufgenommen', entry: 'x', date: '2020-01-01' }, now), false);
  assert.equal(dueForCheck({ status: 'übersprungen', reason: 'kein eigener Auftritt', date: '2020-01-01' }, now), false);
  assert.equal(dueForCheck(dead('2026-12-20'), now), false, 'noch keine Woche vergangen');
  assert.equal(dueForCheck(dead('2026-12-14'), now), true, 'alter Eintrag ohne Zähler gilt als ein Versuch');
  assert.equal(dueForCheck(dead('2026-12-14', 2), now), true);
  assert.equal(dueForCheck(dead('2026-12-14', 3), now), false, 'nach drei Versuchen endgültig');
});

test('Nur Fehler der Modell-API auf Seiten des Katalogs halten den Lauf an', () => {
  assert.equal(modelServiceFault(401), true);
  assert.equal(modelServiceFault(402), true, 'OpenRouter: Guthaben leer');
  assert.equal(modelServiceFault(404), true, 'unbekanntes Modell');
  assert.equal(modelServiceFault(400, 'x/y is not a valid model ID'), true);
  assert.equal(modelServiceFault(429), true);
  assert.equal(modelServiceFault(529), true);
  assert.equal(modelServiceFault(400, '{"error":{"message":"Your credit balance is too low"}}'), true);
  assert.equal(modelServiceFault(400, '{"error":{"message":"invalid request body"}}'), false, 'ein Kandidat darf den Lauf nicht dauerhaft blockieren');
  assert.equal(modelServiceFault(413), false);
});

test('Ein Formfehler bekommt einen zweiten Versuch mit Begründung, eine Ablehnung nicht', async () => {
  const source = { text: 'Abfahrten in Wien', home: 'https://github.com/a/b', repo: 'https://github.com/a/b', owner: 'a' };
  const good = { name: 'Abfahrten', type: 'project', summary: 'Zeigt Abfahrten in Wien an. Damit lassen sich Anzeigen bauen.', provider_name: 'Anna', provider_level: 'community', auth: 'none', tags: ['wien', 'verkehr'], austria_evidence: 'Abfahrten in Wien' };
  const run = async (...answers) => {
    const asked = [];
    const out = await draftEntry(source, { url: source.home }, new Map(), async (s, ids, refused) => { asked.push(refused?.reason); return answers[asked.length - 1]; });
    return { ...out, asked };
  };
  const long = { ...good, summary: 'x'.repeat(400) };
  const second = await run(long, good);
  assert.equal(second.entry.summary, good.summary);
  assert.match(second.asked[1], /summary/);
  assert.equal((await run(good)).asked.length, 1);
  assert.match((await run(long, long)).reject, /Schema/, 'nur ein zweiter Versuch');
  assert.match((await run({ ...good, austria_evidence: 'Vienna' }, { ...good, austria_evidence: 'Vienna, Austria' })).reject, /Österreich-Bezug/, 'die Prüfung bleibt streng');
  assert.equal((await run({ reject: 'kein Bezug' })).asked.length, 1);
});

test('Die Antwort des Modells wird auch neben Denkblöcken gelesen, eine abgeschnittene nicht', () => {
  const thinking = { type: 'thinking', thinking: '' };
  assert.deepEqual(parseDraft({ stop_reason: 'end_turn', content: [thinking, { type: 'text', text: '```json\n{"a":1}\n```' }] }), { a: 1 });
  assert.throws(() => parseDraft({ stop_reason: 'max_tokens', content: [thinking, { type: 'text', text: '{"a":{"b":1}' }] }), /abgeschnitten/);
  assert.throws(() => parseDraft({ stop_reason: 'refusal', content: [] }), /kein JSON \(refusal\)/);
});

test('Das Modell läuft über Anthropic oder OpenRouter, je nach Schlüssel', () => {
  assert.equal(modelTarget({ ANTHROPIC_API_KEY: '', OPENROUTER_API_KEY: '' }), null);
  const router = modelTarget({ ANTHROPIC_API_KEY: '', OPENROUTER_API_KEY: 'r' });
  assert.deepEqual([new URL(router.url).host, router.model, router.headers.authorization], ['openrouter.ai', 'anthropic/claude-haiku-5.5', 'Bearer r']);
  const direct = modelTarget({ ANTHROPIC_API_KEY: 'a', OPENROUTER_API_KEY: 'r' });
  assert.deepEqual([new URL(direct.url).host, direct.model, direct.headers['x-api-key']], ['api.anthropic.com', 'claude-haiku-5-5', 'a']);
  assert.doesNotMatch(JSON.stringify(direct), /"r"|Bearer/);
});

test('Die Obergrenze der Warteschlange gilt auch für gleichzeitig eingereichte Adressen', () => {
  const queue = [{ url: 'https://a.at' }, { url: 'https://b.at' }];
  const { queue: merged, done } = mergeSubmissions(queue, [{ url: 'https://c.at' }, { url: 'https://d.at' }], 3);
  assert.deepEqual(merged.map((c) => c.url), ['https://c.at', 'https://a.at', 'https://b.at']);
  assert.deepEqual(done, [0], 'was nicht mehr hineinpasst, wartet auf einen späteren Lauf');
});

test('Import: EDUC bedeutet nur dann Bildung, wenn Titel oder Beschreibung davon handeln', () => {
  const taken = { ids: new Set(), addresses: new Set() };
  const app = { id: 'abc123', title: { de: 'Bäderampel' }, endpoint_url: ['https://baeder.example.at/'], description: { de: 'Zeigt, wie voll die Wiener Bäder gerade sind.' }, themes: ['EDUC'] };
  assert.deepEqual(toEntry(app, taken).entry.tags, ['freizeit']);
  const school = { ...app, title: { de: 'Schulwegkarte' }, description: { de: 'Sichere Wege zu allen Volksschulen in Graz.' } };
  assert.deepEqual(toEntry(school, taken).entry.tags, ['bildung']);
  const visit = { ...app, title: { de: 'Wien entdecken' }, description: { de: 'Hilft Gästen, die Stadt kennenzulernen.' } };
  assert.deepEqual(toEntry(visit, taken).entry.tags, ['freizeit'], '"kennenzulernen" ist kein Lernen');
});

test('Lebensdauer: Schicksal einer Meldung aus Import und Prüfstatus', () => {
  const ids = new Set(['a', 'b', 'c', 'd', 'e']);
  const status = { a: { status: 'live' }, b: { status: 'blocked' }, c: { status: 'down', archived: true }, d: { status: 'degraded' } };
  assert.equal(fateOf({ status: 'aufgenommen', entry: 'a' }, status, ids), 'lebt');
  assert.equal(fateOf({ status: 'aufgenommen', entry: 'b' }, status, ids), 'unklar');
  assert.equal(fateOf({ status: 'aufgenommen', entry: 'c' }, status, ids), 'tot');
  assert.equal(fateOf({ status: 'aufgenommen', entry: 'd' }, status, ids), 'tot');
  assert.equal(fateOf({ status: 'aufgenommen', entry: 'e' }, status, ids), 'lebt', 'heute aufgenommen, noch nicht geprüft');
  assert.equal(fateOf({ status: 'aufgenommen', entry: 'weg' }, status, ids), null, 'aus dem Katalog entfernt');
  assert.equal(fateOf({ status: 'übersprungen', reason: 'Adresse antwortet nicht' }, status, ids), 'tot');
  assert.equal(fateOf({ status: 'übersprungen', reason: 'kein eigener Auftritt' }, status, ids), null);
  assert.equal(fateOf({ status: 'übersprungen', reason: 'Adresse bereits im Katalog' }, status, ids), null);
});

test('Lebensdauer: Auswertung nach Jahr und Quelle', () => {
  const imported = {};
  for (let i = 0; i < 12; i++) imported[`x${i}`] = { status: 'übersprungen', reason: 'Adresse antwortet nicht', year: 2013, sources: ['wien-ogd'] };
  imported.live = { status: 'aufgenommen', entry: 'a', year: 2024, sources: ['wien-ogd', 'linz-open-data'] };
  imported.none = { status: 'übersprungen', reason: 'kein eigener Auftritt', year: 2024 };
  const r = survival(imported, { a: { status: 'live' } }, new Set(['a']), new Map([['wien-ogd', 'Wien']]));
  assert.equal(r.registered, 14);
  assert.deepEqual(r.total, { n: 13, lebt: 1, unklar: 0, tot: 12 });
  assert.deepEqual(r.years.map((y) => [y.year, y.n, y.lebt]), [[2013, 12, 0], [2024, 1, 1]]);
  assert.deepEqual(r.sources.map((s) => [s.id, s.name, s.n]), [['wien-ogd', 'Wien', 13]], 'nur Quellen mit mindestens zehn Anwendungen');
});

test('Import: Meldejahr und genutzte Quellen werden für jede Meldung festgehalten', () => {
  assert.deepEqual(facts({ created: '2014-03-01', publisher: ['Stadt Wien', 'Stadt Wien', 'Unbekannt'] }), { year: 2014, sources: ['wien-ogd'] });
  assert.deepEqual(facts({}), {});
});

test('Änderungen: neue und verschwundene Inhalte, nur bei vollständigen Lesungen', () => {
  const reading = (names, extra = {}) => ({ sources: [{ kind: 'wfs', ok: true, count: names.length, ...extra }], resources: names.map((n) => ({ kind: 'layer', name: n, title: n.toUpperCase() })) });
  const diff = diffDetails(reading(['a', 'b']), reading(['b', 'c']), [100]);
  assert.deepEqual(diff.added.map((r) => r.name), ['c']);
  assert.deepEqual(diff.removed.map((r) => r.name), ['a']);
  assert.equal(diffDetails(reading(['a']), { sources: [{ ok: false }], resources: [] }), null, 'Ausfall ist kein Verschwinden');
  assert.equal(diffDetails(reading(['a', 'b']), reading(['a'], { truncated: true })), null, 'abgeschnittene Liste');
  assert.equal(diffDetails(reading(['a', 'b']), reading(['a']), [1]), null, 'Grenze erreicht');
  assert.equal(complete(null), false);
});

test('Änderungen: Protokoll, neueste zuerst, ohne leere Ereignisse, mit Ablauf', () => {
  let log = { since: '2026-01-01', events: [{ date: '2024-01-01', entry: 'alt', added: [], removed: [], added_total: 1, removed_total: 0 }] };
  log = recordChange(log, 'x', { added: [], removed: [] }, '2026-02-01');
  assert.equal(log.events.length, 1);
  log = recordChange(log, 'x', { added: Array.from({ length: 250 }, (_, i) => ({ kind: 'dataset', name: String(i) })), removed: [] }, '2026-02-01');
  assert.equal(log.since, '2026-01-01');
  assert.deepEqual(log.events.map((e) => e.entry), ['x'], 'älter als ein gutes Jahr fällt weg');
  assert.equal(log.events[0].added_total, 250);
  assert.equal(log.events[0].added.length, 200);
});

test('Abzeichen: gültiges SVG mit Zahl und ohne fremdes Markup', () => {
  const svg = badgeSvg(202);
  assert.match(svg, /^<svg [^>]*role="img"/);
  assert.match(svg, /202 Projekte bauen darauf/);
  assert.match(badgeSvg(1), /1 Projekt baut darauf/);
});

test('the night picture draws every light and every state', () => {
  const svg = nightSvg({ width: 10, height: 5, lands: ['M0 0h9z', 'M1 1h2z'], lights: [[1, 2, 1], [3, 4, 1], [5, 1, 400]] });
  assert.equal(svg.match(/fill-rule/g).length, 1);
  assert.equal(svg.match(/<path d=/g).length, 2);
  // Each light twice: once as halo, once as core.
  for (const at of ['M1 2h0', 'M3 4h0', 'M5 1h0']) assert.equal(svg.split(at).length - 1, 2);
});

test('the header band shows the place, then the state, otherwise the whole country', () => {
  const linz = viewOf({ land: 'Oberösterreich', place: 'Linz' });
  assert.equal(linz.label, 'Linz');
  assert.ok(linz.x > 0.5 && linz.x < 0.8 && linz.y > 0.1 && linz.y < 0.5);
  assert.equal(viewOf({ land: 'Tirol' }).label, 'Tirol');
  assert.ok(viewOf({ land: 'Tirol' }).x < viewOf({ land: 'Wien' }).x);
  assert.equal(viewOf({ land: 'AT' }).label, undefined);
});

test('Jede Seite nennt genau eine Adresse für Suchmaschinen', () => {
  const once = canonical('<head><title>x</title></head>', 'https://agenthub.at/e/a/');
  assert.match(once, /<link rel="canonical" href="https:\/\/agenthub\.at\/e\/a\/">/);
  assert.equal(canonical(once, 'https://other.at/'), once);
});

test('an address that leads to something else is noticed, a move under the same name is not', async () => {
  const { strayed, trusted } = await import('../scripts/check.mjs');
  const google = ['Google Public Data Explorer', 'https://www.google.com/publicdata/explore?ds=z8'];
  assert.equal(strayed(...google, 'https://datacommons.org/', 'Home - Data Commons'), 'moved');
  assert.equal(strayed('Verlauf der Reproduktionszahl', 'https://sites.google.com/view/corona-at', 'https://accounts.google.com/v3/signin/identifier?continue=x'), 'login');
  assert.equal(strayed('Laketheory', 'https://laketheory.com', 'https://www.hugedomains.com/domain_profile.cfm?d=laketheory.com'), 'parked');
  assert.equal(strayed('Interaktive Verkehrsunfallkarte', 'https://www.statistik.at/web_de/verkehr/index.html', 'https://www.statistik.at/', 'Startseite - STATISTIK AUSTRIA'), 'moved');
  for (const [name, from, to, title] of [
    ['Tyrolean Map', 'https://simon04.github.io/tyrolean-map/', 'https://tyrolean-map.legner.me/', 'Tyrolean Map'],
    ['COVID-19-Analysen', 'https://www.covidanalysen.at', 'https://just-the-covid-facts.neuwirth.priv.at/', 'COVID-19 Analysen'],
    ['Pendlerrechner', 'https://pendlerrechner.bmf.gv.at/pendlerrechner/', 'https://pendlerrechner.bmf.gv.at/', 'BMF - Pendlerrechner'],
    ['Wiener Baumdichte', 'https://underdark.wordpress.com/2012/03/04/hexagonal-grids/', 'https://anitagraser.com/2012/03/04/hexagonal-grids/', 'Mapping Density'],
    ['Historische Karten', 'https://arcg.is/0OO4aO', 'https://www.arcgis.com/apps/webappviewer/index.html?id=1', 'ArcGIS Web Application'],
    ['GeoSphere', 'https://geosphere.at/', 'https://www.geosphere.at/de', 'GeoSphere Austria'],
  ]) assert.equal(strayed(name, from, to, title), null, name);

  const now = Date.parse('2026-12-23');
  const silent = { status: 'down', http: 0, ms: 1 };
  assert.equal(trusted({ hand_checked: '2026-12-01' }, silent, now).status, 'blocked');
  assert.equal(trusted({ hand_checked: '2026-01-01' }, silent, now).status, 'down');
  assert.equal(trusted({}, silent, now).status, 'down');
  assert.equal(trusted({ hand_checked: '2026-12-01' }, { status: 'down', http: 503 }, now).status, 'down');
});

test('only what is known to be free of charge counts as not commercial', async () => {
  const { propsOf } = await import('../scripts/build.mjs');
  const e = { urls: { home: 'https://a.at' }, status: { state: 'live' } };
  assert.ok(!propsOf(e).includes('frei'));
  assert.ok(propsOf({ ...e, commercial: false }).includes('frei'));
});
