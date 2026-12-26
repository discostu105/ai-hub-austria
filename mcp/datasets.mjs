// The datasets of data.gv.at that lead to data, searchable one by one. The list comes from catalog/datensatzsuche.json, which
// the weekly run writes. The build makes two files of it: the index with all words, and one line per dataset with the rest.
// Both are read as text and only the needed lines are parsed: a worker has a few milliseconds per request.
import { fold } from '../site/search.js';
import { createReader, missing, placeFactor, rank, stems, wordList } from './search.mjs';

// Where a word stands: in the title, in the keywords, or in the name of the publisher.
const WEIGHTS = [1, 0.7, 0.35];
const STATES = ['Burgenland', 'Kärnten', 'Niederösterreich', 'Oberösterreich', 'Salzburg', 'Steiermark', 'Tirol', 'Vorarlberg', 'Wien'];
export const datasetPage = (id) => `https://www.data.gv.at/datasets/${id}`;

// "INVEKOS Schläge Österreich 2026-1" and "… 2025" are one dataset in several editions, and so are the tiles of one height model.
const editionKey = (row) => `${fold(row.title)
  .replace(/crs\d+res\w+/g, ' ')
  .replace(/\b\d{1,2}\.\s?\d{1,2}\.\s?(?:19|20)\d\d\b/g, ' ')
  .replace(/\b(?:19|20)\d\d(?:\s?[-/]\s?\d{1,4})?\b/g, ' ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}|${row.publisher ?? ''}`;
const newestYear = (row) => Math.max(0, ...(row.title.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? []).map(Number));

// Some publishers leave out where they are, but the title says it: "Apotheken Graz".
function placeInTitle(row, places) {
  if (row.land || row.place) return row;
  const words = ` ${fold(row.title).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const land = STATES.find((name) => words.includes(` ${fold(name)} `));
  const town = Object.keys(places).find((name) => !STATES.includes(name) && words.includes(` ${fold(name)} `));
  return town ? { ...row, land: places[town].land, place: town } : land ? { ...row, land } : row;
}

// `resources` are the contents of all entries. Some entries list their datasets themselves: those rows point back to the entry,
// and `covered` names the resources that need not be found a second time.
export function buildDatasets({ date = null, datasets: listed }, resources = [], places = {}) {
  const datasets = listed.map((row) => placeInTitle(row, places));
  const ids = new Set(datasets.map((row) => row.id));
  const covered = resources.flatMap(([, kind, name], r) => (kind === 'dataset' && ids.has(name) ? [r] : []));
  const ownerOf = new Map(covered.map((r) => [resources[r][2], resources[r][0]]));
  const owners = [...new Set(ownerOf.values())].sort();
  const groups = Map.groupBy(datasets, editionKey);
  // The newest edition first, and the datasets changed last: whatever comes first wins when several fit equally well.
  const younger = (a, b) => (b.updated ?? '').localeCompare(a.updated ?? '') || (a.id < b.id ? -1 : 1);
  const rows = [...groups.values()].map((g) => g.sort((a, b) => newestYear(b) - newestYear(a) || (b.title > a.title ? 1 : b.title < a.title ? -1 : 0) || younger(a, b)))
    .sort(([a], [b]) => younger(a, b)).flat();
  // Vienna is a city and a state. The state is enough, as in the entries of the catalog.
  const towns = rows.map((row) => (row.land === 'Wien' ? undefined : row.place));
  const names = [...new Set(towns.filter(Boolean))].sort();
  const vocab = new Map(); // stem -> Map(row -> place in WEIGHTS)
  rows.forEach((row, n) => [row.title, (row.keywords ?? []).join(' '), row.publisher ?? ''].forEach((text, field) => {
    for (const word of stems(text)) {
      const at = vocab.get(word) ?? vocab.set(word, new Map()).get(word);
      if (!at.has(n)) at.set(n, field);
    }
  }));
  const words = [...vocab.keys()].sort();
  let last;
  let group = -1;
  const index = {
    date,
    rows: rows.length,
    // Which edition belongs to which dataset, and where it is from: one number per row.
    group: rows.map((row) => { const key = editionKey(row); if (key !== last) group++; last = key; return group; }),
    land: rows.map((row) => STATES.indexOf(row.land) + 1).join(''),
    place: towns.map((town) => names.indexOf(town) + 1),
    names,
    owner: rows.map((row) => owners.indexOf(ownerOf.get(row.id)) + 1),
    owners,
    covered,
    words: words.join(' '),
    // Per word the rows it stands in, each as distance to the one before, times three plus the field.
    posts: words.map((word) => { let before = 0; return [...vocab.get(word)].sort(([a], [b]) => a - b).map(([n, field]) => { const step = n - before; before = n; return (step * 3 + field).toString(36); }).join(','); }).join(' '),
  };
  const lines = rows.map(({ keywords, land, place, ...row }) => JSON.stringify({ ...row, place: place ?? land }));
  return { index, lines: lines.join('\n') };
}

export function createDatasets({ index, lines }, places) {
  const words = index.words.split(' ');
  const posts = index.posts.split(' ');
  const numberOf = (word) => {
    let [low, high] = [0, words.length - 1];
    while (low < high) { const mid = (low + high) >> 1; if (words[mid] < word) low = mid + 1; else high = mid; }
    return low;
  };
  const list = wordList(words, (word) => words[numberOf(word)] === word);
  const source = {
    find: list.find,
    each(word, hit) {
      let n = 0;
      for (const step of posts[numberOf(word)].split(',')) { const v = parseInt(step, 36); n += Math.floor(v / 3); hit(n, WEIGHTS[v % 3]); }
    },
  };
  const read = createReader(places, list);
  const where = (n) => ({ land: STATES[index.land[n] - 1] ?? 'AT', place: index.names[index.place[n] - 1] });

  const covered = new Set(index.covered);
  let texts;
  // What an answer shows of one row. `files` are the links worth calling, the one with the data first.
  function row(n) {
    texts ??= lines.split('\n');
    const { id, links, files, ...rest } = JSON.parse(texts[n]);
    return { entry_id: index.owners[index.owner[n] - 1] ?? 'data-gv-at', kind: 'dataset', name: id, ...rest, files: links.map(([format, url]) => ({ format: format || undefined, url })), all_files: files, page: datasetPage(id) };
  }

  // [{ n, rank, cover, missing, editions }], one per dataset. A year in the question picks the edition.
  function search(query, { entry_id, limit = 20 } = {}) {
    const { terms, place, placeTerms } = read(query);
    const used = terms.length ? terms : placeTerms;
    if (!used.length) return [];
    const nationwide = !place && /\b(?:osterreich|austria|bundesweit|nationwide)/.test(fold(query));
    const best = new Map();
    for (const [n, hit] of rank(used, source, 5000)) {
      if (entry_id && entry_id !== 'data-gv-at' && index.owners[index.owner[n] - 1] !== entry_id) continue;
      const from = where(n);
      const value = hit.sum * hit.share * (terms.length ? placeFactor(from, place) : 1) * (place ? 1 : from.land === 'AT' ? (nationwide ? 1.4 : 1.1) : nationwide ? 0.8 : 1);
      const known = best.get(index.group[n]);
      if (!known || value > known.rank * 1.001) best.set(index.group[n], { n, rank: value, hit });
    }
    const ranked = [...best.values()].sort((a, b) => b.rank - a.rank || a.n - b.n);
    const top = ranked[0]?.rank ?? 0;
    return ranked.filter((r) => r.rank >= top * 0.35).slice(0, limit).map(({ n, rank: value, hit }) => ({
      n, rank: value, share: hit.share, cover: hit.cover, missing: missing(used, hit),
      editions: index.group.lastIndexOf(index.group[n]) - index.group.indexOf(index.group[n]),
    }));
  }

  return { search, row, covers: (r) => covered.has(r) };
}
