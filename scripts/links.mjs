// Weekly report on dead links at data.gv.at. Reads every dataset with its links through the portal's search API,
// asks the DNS for every host behind them and calls a sample of links on the hosts that exist.
// Writes catalog/links.json. A link counts as dead only on hard evidence: its host has no address, or the server
// itself says the page is gone. Time-outs, bot protection and certificate problems prove nothing and stay open.
// The same reading also gives the weekly index of all datasets (datensaetze.mjs).
import { createHash } from 'node:crypto';
import { Resolver, lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { join } from 'node:path';
import { CATALOG, USER_AGENT, readJson, writeJson, mapLimit } from './lib.mjs';
import { looksMissing } from './check.mjs';
import { clean, normalizePublisher } from './describe.mjs';
import { FIELDS, SEARCH_FILE, filesOf, german, isPublicUrl, loadSnapshots, snapshotDue, writeSnapshot } from './datensaetze.mjs';

export { isPublicUrl };

const LINKS_FILE = join(CATALOG, 'links.json');
const API = 'https://www.data.gv.at/api/hub/search';
const MAX_AGE_DAYS = 7;
const PAGE = 1000;
// Links called per host and run. Hosts with fewer links are checked completely, larger ones by a sample that changes every run.
export const SAMPLE = 12;
const HOSTS_AT_ONCE = 24;
const PAUSE_MS = 1000;
const EXAMPLES = 3;
const NAMESERVERS = [['1.1.1.1', '1.0.0.1'], ['9.9.9.9', '149.112.112.112'], ['8.8.8.8', '8.8.4.4']];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The limit covers the body too. One server that stalls halfway through an answer must not hold up the whole pipeline.
const call = (url, accept, ms) => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(ms), headers: { 'user-agent': USER_AGENT, accept } });

// The links are written by strangers. A public name or a redirect can still lead into the network this script runs in,
// so every address is resolved before it is called, and nothing that is not on the public internet is called at all.
// One list per family: the rule for IPv4 written as IPv6 (::ffff:) would otherwise match every IPv4 address.
const INTERNAL = {
  ipv4: ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/3'],
  ipv6: ['::/96', '::ffff:0:0/96', '64:ff9b::/96', '64:ff9b:1::/48', '2002::/16', 'fc00::/7', 'fe80::/10', 'fec0::/10', 'ff00::/8'],
};
for (const [family, nets] of Object.entries(INTERNAL)) {
  INTERNAL[family] = new BlockList();
  for (const net of nets) {
    const [address, bits] = net.split('/');
    INTERNAL[family].addSubnet(address, Number(bits), family);
  }
}
export function isInternalAddress(ip) {
  const family = { 4: 'ipv4', 6: 'ipv6' }[isIP(ip)];
  return !family || INTERNAL[family].check(ip, family);
}

async function isPublicTarget(url) {
  if (!isPublicUrl(url)) return false;
  const addresses = await lookup(new URL(url).hostname, { all: true });
  return addresses.length > 0 && addresses.every(({ address }) => !isInternalAddress(address));
}

// One dataset in the form the report needs: every address once, only those that can be called.
export function toDataset(raw) {
  return {
    id: String(raw.id),
    title: clean(german(raw.title), 140),
    publisher: normalizePublisher(raw.publisher?.name)?.name ?? '',
    urls: filesOf(raw).map((f) => f.url),
  };
}

async function api(path) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await call(`${API}/${path}`, 'application/json', 45000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).result;
    } catch (err) {
      if (attempt >= 3) throw err;
      await sleep(3000 * attempt);
    }
  }
}

async function loadDatasets() {
  let page = await api(`search?filter=dataset&limit=${PAGE}&scroll=true&aggregation=false&includes=${FIELDS}`);
  const total = page.count;
  const byId = new Map();
  while (page.results?.length) {
    for (const raw of page.results) byId.set(raw.id, raw);
    if (byId.size >= total) break;
    page = await api(`scroll?scrollId=${encodeURIComponent(page.scrollId)}`);
  }
  // A list that breaks off would look like a wave of repaired links.
  if (!total || byId.size < total * 0.98) throw new Error(`nur ${byId.size} von ${total} Datensätzen gelesen`);
  return [...byId.values()];
}

// Reads what several independent name servers say about a host. "weg" needs all of them to say there is no address;
// one address is enough for "da", and anything in between stays open.
export function hostVerdict(answers) {
  if (answers.includes('da')) return 'da';
  return answers.length && answers.every((a) => a === 'weg') ? 'weg' : 'offen';
}

async function askNameserver(host, servers) {
  const resolver = new Resolver({ timeout: 4000, tries: 2 });
  resolver.setServers(servers);
  const answers = await Promise.all(['resolve4', 'resolve6'].map((method) => resolver[method](host).then((a) => (a.length ? 'da' : 'weg'), (err) => (['ENOTFOUND', 'ENODATA'].includes(err.code) ? 'weg' : 'offen'))));
  return hostVerdict(answers);
}

async function lookUp(host) {
  const answers = [];
  for (const servers of NAMESERVERS) {
    answers.push(await askNameserver(host, servers));
    if (answers.at(-1) === 'da') return 'da';
  }
  return hostVerdict(answers);
}

// What one call says about a link. Only "gone" and "not found" are proof; everything else may be the check's own fault.
export function linkVerdict(http) {
  if (http >= 200 && http < 400) return 'ok';
  return http === 404 || http === 410 ? 'weg' : 'offen';
}

export async function callOnce(url, { ms = 12000, allowed = isPublicTarget } = {}) {
  try {
    let res;
    for (let hops = 0, target = url; ; hops++) {
      if (hops > 5 || !(await allowed(target))) return 'offen';
      res = await call(target, '*/*', ms);
      const next = [301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location');
      if (!next) break;
      await res.body?.cancel();
      target = new URL(next, target).href;
    }
    const verdict = linkVerdict(res.status);
    if (verdict === 'ok' && /html/i.test(res.headers.get('content-type') ?? '')) {
      const reader = res.body?.getReader();
      const { value } = (await reader?.read()) ?? {};
      await reader?.cancel();
      if (value && looksMissing(new TextDecoder().decode(value).slice(0, 20000))) return 'weg';
    } else await res.body?.cancel();
    return verdict;
  } catch {
    return 'offen';
  }
}

// A "not found" is asked a second time before it counts.
async function callLink(url) {
  const verdict = await callOnce(url);
  if (verdict !== 'weg') return verdict;
  await sleep(1500);
  return callOnce(url);
}

// Some servers answer "not found" to every automatic call, whatever the address. If a server confirmed none of its
// links, its "not found" only counts when at least its own start page answers.
export function believe(results, startPage) {
  if (startPage === 'ok' || results.some((r) => r.verdict === 'ok')) return results;
  return results.map((r) => (r.verdict === 'weg' ? { ...r, verdict: 'offen' } : r));
}

// A stable random choice: the same day gives the same links, another run looks at others.
export function sample(list, n, seed) {
  if (list.length <= n) return list;
  const order = (x) => createHash('sha1').update(`${seed}|${x.url}`).digest('hex');
  return list.map((x) => [order(x), x]).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, n).map(([, x]) => x);
}

const example = ({ url, dataset }) => ({ id: dataset.id, title: dataset.title, publisher: dataset.publisher, url });

// Puts the report together. hostState: host -> da | weg | offen. calls: host -> [{ url, dataset, verdict }].
// Every dataset with links falls into one group: dead (all links on missing hosts), unchecked (the remaining hosts gave
// no usable answer to any call) or answering (at least one of its hosts does answer; the single link may still be gone).
// `since` is the day this report first saw a host missing, not the day it disappeared.
export function report(datasets, hostState, calls, previous, date) {
  const hosts = new Map();
  const publishers = new Set();
  const answers = (host) => (calls.get(host) ?? []).some((r) => r.verdict !== 'offen');
  const counts = { datasets: datasets.length, with_links: 0, links: 0, dead_links: 0, dead_datasets: 0, partly_dead_datasets: 0, unchecked_datasets: 0, answering_datasets: 0 };
  for (const dataset of datasets) {
    if (!dataset.urls.length) continue;
    counts.with_links++;
    let dead = 0;
    let answering = false;
    for (const url of dataset.urls) {
      const host = new URL(url).hostname;
      const h = hosts.get(host) ?? { host, links: 0, datasets: new Set(), publishers: new Set(), list: [] };
      hosts.set(host, h);
      h.links++;
      h.datasets.add(dataset.id);
      if (dataset.publisher) h.publishers.add(dataset.publisher);
      counts.links++;
      if (hostState.get(host) === 'weg') {
        dead++;
        if (h.list.length < EXAMPLES) h.list.push(example({ url, dataset }));
      } else answering ||= answers(host);
    }
    counts.dead_links += dead;
    if (dead === dataset.urls.length) {
      counts.dead_datasets++;
      publishers.add(dataset.publisher);
      continue;
    }
    if (dead) counts.partly_dead_datasets++;
    counts[answering ? 'answering_datasets' : 'unchecked_datasets']++;
  }
  const since = new Map((previous?.gone ?? []).map((g) => [g.host, g.since]));
  const byLinks = (a, b) => b.datasets - a.datasets || b.links - a.links || a.host.localeCompare(b.host);
  const all = [...hosts.values()];
  const gone = all.filter((h) => hostState.get(h.host) === 'weg')
    .map((h) => ({ host: h.host, since: since.get(h.host) ?? date, links: h.links, datasets: h.datasets.size, publishers: h.publishers.size, examples: h.list }))
    .sort(byLinks);
  const checked = { links: 0, ok: 0, weg: 0, offen: 0 };
  const missing = [];
  const unchecked = [];
  for (const h of all) {
    const results = calls.get(h.host) ?? [];
    if (!results.length) continue;
    const n = { ok: 0, weg: 0, offen: 0 };
    for (const r of results) n[r.verdict]++;
    if (n.offen === results.length) unchecked.push({ host: h.host, links: h.links, datasets: h.datasets.size });
    checked.links += results.length;
    for (const k of ['ok', 'weg', 'offen']) checked[k] += n[k];
    if (n.weg) missing.push({ host: h.host, links: h.links, datasets: h.datasets.size, checked: results.length, missing: n.weg, examples: results.filter((r) => r.verdict === 'weg').slice(0, EXAMPLES).map(example) });
  }
  missing.sort((a, b) => b.missing / b.checked - a.missing / a.checked || byLinks(a, b));
  return {
    checked: date,
    ...counts,
    hosts: { total: hosts.size, gone: gone.length, open: all.filter((h) => hostState.get(h.host) === 'offen').length },
    gone,
    dead_publishers: publishers.size,
    sampled: { per_host: SAMPLE, ...checked, hosts: missing },
    unchecked: unchecked.sort(byLinks),
  };
}

export async function checkLinks(datasets, previous, date) {
  const byHost = new Map();
  for (const dataset of datasets) {
    for (const url of dataset.urls) {
      const host = new URL(url).hostname;
      if (!byHost.has(host)) byHost.set(host, []);
      byHost.get(host).push({ url, dataset });
    }
  }
  const hosts = [...byHost.keys()];
  console.log(`  ${datasets.length} Datensätze gelesen, ${hosts.length} Server.`);

  const hostState = new Map();
  await mapLimit(hosts, 20, async (host) => { hostState.set(host, await lookUp(host)); });
  // If no name server can be reached, every host looks open and nothing was learned.
  if (hosts.filter((h) => hostState.get(h) === 'da').length < hosts.length / 2) throw new Error('Namensauflösung gestört');

  // One host gets one call at a time with a pause in between.
  const calls = new Map();
  await mapLimit(hosts.filter((h) => hostState.get(h) === 'da'), HOSTS_AT_ONCE, async (host) => {
    const results = [];
    let silent = 0;
    for (const link of sample(byHost.get(host), SAMPLE, date)) {
      // A host that refuses three calls in a row will refuse the rest too.
      if (silent >= 3) break;
      if (results.length) await sleep(PAUSE_MS);
      const verdict = await callLink(link.url);
      silent = verdict === 'offen' ? silent + 1 : 0;
      results.push({ ...link, verdict });
    }
    const doubtful = results.some((r) => r.verdict === 'weg') && !results.some((r) => r.verdict === 'ok');
    calls.set(host, doubtful ? believe(results, await callOnce(`${new URL(results[0].url).origin}/`)) : results);
  });
  return report(datasets, hostState, calls, previous, date);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const previous = readJson(LINKS_FILE, null);
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const due = process.argv.includes('--force') || !previous || now - Date.parse(previous.checked) >= MAX_AGE_DAYS * 86400000;
  const indexDue = snapshotDue(loadSnapshots(), now);
  if (!due && !indexDue) {
    console.log(`Links zuletzt am ${previous.checked} geprüft, nächste Prüfung nach ${MAX_AGE_DAYS} Tagen.`);
  } else {
    let raws = [];
    let result = previous;
    try {
      raws = await loadDatasets();
      if (due) {
        result = await checkLinks(raws.map(toDataset), previous, date);
        writeJson(LINKS_FILE, result);
        console.log(`${result.dead_links} von ${result.links} Links zeigen auf ${result.hosts.gone} Server, die es nicht gibt. ${result.dead_datasets} Datensätze sind dadurch ohne Daten.`);
        console.log(`Stichprobe: ${result.sampled.weg} von ${result.sampled.links} Links melden „nicht gefunden“, ${result.sampled.offen} nicht prüfbar.`);
      }
    } catch (err) {
      // The report is an extra. If the portal is down, the last one stays and shows its date.
      console.log(`Linkprüfung nicht möglich, alter Stand bleibt: ${err.message}`);
    }
    // The datasets may have been read even though the check of the servers failed. Then the last known servers count.
    // After a successful check there is always a new index, so that both fall on the same day and read the portal once.
    if (raws.length && (indexDue || result !== previous)) {
      try {
        const index = writeSnapshot(raws, new Set((result?.gone ?? []).map((g) => g.host)), date, { search: SEARCH_FILE });
        console.log(`Index ${index.file} mit ${index.rows} Datensätzen geschrieben, ${(index.bytes / 1e6).toFixed(1)} MB.`);
      } catch (err) {
        console.log(`Index nicht geschrieben, alter Stand bleibt: ${err.message}`);
      }
    }
  }
}
