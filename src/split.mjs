// The split of a story's bundle into the files a story page loads: a core with no text of any language, a file per
// language for the core's texts, chunks of pages with a file per language each, and the engine's data that only its
// viewport needs. parts.mjs holds the merge that puts them together again, and the names of the parts.
import assert from 'node:assert/strict';
import zlib from 'zlib';
import { PART_AT, mergePart, chunkOf, chunkName, langPart } from './parts.mjs';

// the pages of one chunk
export const CHUNK = 3;
// the page fields the core keeps for every page: the contents list, the page count and the routes work from them
const CORE_PAGE = ['id', 'when'], CORE_PAGE_TEXT = ['title', 'date'];
// the interface fields of every language the language picker shows
const CORE_UI = ['name', 'dir'];

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const MOVED = Symbol('moved');

// Splits a bundle. deferred names the keys of the engine's shared data that go to the part "base", whole. shown
// gives, for an image only page texts show, the indexes of those pages: its caption and credit go to their chunks.
// Returns { core, parts }, parts a Map of each part's name to its data in the story's order of chunks.
//
// A language leaf is an object whose keys are exactly the story's languages. Its value for language l goes to l's
// file at the same path, and nothing else moves. In an array, a leaf that moved leaves a null in its slot.
export function splitBundle(bundle, { size = CHUNK, deferred = [], shown = {} } = {}) {
  const langs = bundle.languages, E = bundle.engine;
  // a real "@" key would read as an array's slots in the merge
  if (JSON.stringify(bundle).includes(`"${PART_AT}":`)) throw new Error(`the bundle holds a key "${PART_AT}", which names an array's slots in a part`);
  const isLeaf = v => isObject(v) && Object.keys(v).length === langs.length && langs.every(l => Object.hasOwn(v, l));
  const parts = new Map(), part = name => { if (!parts.has(name)) parts.set(name, {}); return parts.get(name); };
  // a path is a list of [key, inArray]; an array on the way becomes { "@": { index: … } }
  const setAt = (tree, path, value) => {
    let node = tree;
    path.forEach(([key, inArray], i) => {
      const holder = inArray ? (node[PART_AT] ??= {}) : node;
      if (i === path.length - 1) holder[key] = holder[key] === undefined ? value : mergePart(holder[key], value);
      else node = holder[key] ??= {};
    });
  };
  // the value that stays in place, or MOVED for a leaf. to(lang) names the parts a leaf's text goes to.
  const path = [];
  const walk = (v, to) => {
    if (isLeaf(v)) { for (const l of langs) for (const name of to(l)) setAt(part(name), path, { [l]: v[l] }); return MOVED; }
    if (Array.isArray(v)) {
      if (v.every(x => x === null || typeof x !== 'object')) return v;
      return v.map((x, i) => { path.push([i, true]); const r = walk(x, to); path.pop(); return r === MOVED ? null : r; });
    }
    if (!isObject(v)) return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) { path.push([k, false]); const r = walk(x, to); path.pop(); if (r !== MOVED) out[k] = r; }
    return out;
  };
  const under = (key, inArray, f) => { path.push([key, inArray]); const r = f(); path.pop(); return r; };
  const toLang = l => [langPart(l)];
  const chunks = Math.ceil(bundle.pages.length / size);
  for (const l of langs) part(langPart(l));
  for (let c = 0; c < chunks; c++) { part(`chunk/${chunkName(c)}`); for (const l of langs) part(`chunk/${chunkName(c)}.${l}`); }

  const core = {};
  for (const [key, value] of Object.entries(bundle)) under(key, false, () => {
    if (key === 'pages') {
      core.pages = value.map((page, i) => under(i, true, () => {
        const c = chunkName(chunkOf(i, size)), toChunk = l => [`chunk/${c}.${l}`], keep = {};
        for (const [k, v] of Object.entries(page)) under(k, false, () => {
          if (CORE_PAGE.includes(k)) { keep[k] = v; return; }
          const inCore = CORE_PAGE_TEXT.includes(k), r = walk(v, inCore ? toLang : toChunk);
          if (r === MOVED) return;
          if (inCore) keep[k] = r; else setAt(part(`chunk/${c}`), path, r);
        });
        return keep;
      }));
    } else if (key === 'ui' && isLeaf(value)) {
      // the picker lists every language by its own name, so those stay; the rest of a language's strings go to its file
      core.ui = Object.fromEntries(langs.map(l => [l, Object.fromEntries(CORE_UI.filter(k => value[l]?.[k] !== undefined).map(k => [k, value[l][k]]))]));
      for (const l of langs) setAt(part(langPart(l)), path, { [l]: value[l] });
    } else if (key === 'images' && isObject(value)) {
      core.images = {};
      for (const [id, image] of Object.entries(value)) under(id, false, () => {
        const at = shown[id]?.length ? [...new Set(shown[id].map(i => chunkName(chunkOf(i, size))))] : null;
        const r = walk(image, at ? l => at.map(c => `chunk/${c}.${l}`) : toLang);
        if (r !== MOVED) core.images[id] = r;
      });
    } else if (key === 'glossary' && isObject(value)) {
      // the core keeps the count: an entry's texts go to the glossary's file of each language, the rest to its own
      const { entries, ...keep } = value;
      core.glossary = keep;
      under('entries', false, () => { for (const [id, entry] of Object.entries(entries ?? {})) under(id, false, () => {
        const r = walk(entry, l => [`glossary.${l}`]);
        if (r !== MOVED) setAt(part('glossary'), path, r);
      }); });
    } else if (key === E && isObject(value)) {
      core[key] = {};
      for (const [k, v] of Object.entries(value)) under(k, false, () => {
        if (deferred.includes(k)) { setAt(part('base'), path, v); return; }
        const r = walk(v, toLang);
        if (r !== MOVED) core[key][k] = r;
      });
    } else {
      const r = walk(value, toLang);
      if (r !== MOVED) core[key] = r;
    }
  });
  return { core, parts };
}

// The bundle the parts make: the core with every part merged in the order given.
export function joinBundle(core, parts) {
  let bundle = structuredClone(core);
  for (const data of parts) bundle = mergePart(bundle, structuredClone(data));
  return bundle;
}

// Holds a split to the bundle it came from: merged in the order written and in the reverse, it is the bundle again.
export function checkSplit(bundle, { core, parts }) {
  const all = [...parts.values()];
  assert.deepStrictEqual(joinBundle(core, all), bundle, 'the parts of the bundle do not merge back to it');
  assert.deepStrictEqual(joinBundle(core, all.toReversed()), bundle, 'the parts of the bundle merge back to it in one order alone');
}

// A string of JSON as a JavaScript string: a browser parses JSON.parse('…') faster than the same object literal
const jsString = json => `'${json.replace(/[\\']/g, '\\$&').replace(/[\u2028\u2029]/g, c => c === '\u2028' ? '\\u2028' : '\\u2029')}'`;

// The files of a split under the story's build folder: core.js defines BUNDLE, and every other file hands its part
// to KITAP_PART, which the story page defines. Returns { id, files, sizes }: the folder's name, the first ten hex
// digits of the hash of every file, each file's text by its path under the folder, and each part's gzip size.
export function partFiles({ core, parts }, hash) {
  const files = { 'core.js': `const BUNDLE=JSON.parse(${jsString(JSON.stringify(core))});\n` };
  for (const [name, data] of parts) files[`${name}.js`] = `KITAP_PART(${JSON.stringify(name)},JSON.parse(${jsString(JSON.stringify(data))}));\n`;
  const id = hash(Object.keys(files).sort().map(f => `${f}\n${files[f]}`).join('')).slice(0, 10);
  const sizes = Object.fromEntries(Object.entries(files).map(([f, text]) => [f.replace(/\.js$/, ''), zlib.gzipSync(text).length]));
  return { id, files, sizes };
}
