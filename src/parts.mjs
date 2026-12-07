// The parts of a story's bundle, as the story page loads them. The build splits a bundle into a core, a file per
// language and chunks of pages, see split.mjs, and the page merges the parts it loads back into the core. This file
// has no imports and touches no document: the build inlines it into dist/kitap.js with its exports taken off, and
// the tests call it as it is.

// In a part, { "@": { "3": value } } stands for an array with something for slot 3. A part holds an array of its own
// only as a whole value, which then has no "@" below it.
export const PART_AT = '@';
const isPartObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// Merges a part into what is there and returns the result. An object merges by key and an "@" object by index. An
// array merges slot by slot into an array an "@" part made before it, else it is taken as it is. A null fills a
// place that holds nothing and leaves any other alone: so a real null is kept, and the null a moved text left in
// an array does not undo the text. With parts the split made, every order of merging gives the same bundle.
export function mergePart(target, src) {
  if (src === null) return target === undefined ? null : target;
  if (Array.isArray(src)) {
    if (!Array.isArray(target)) return src;
    for (let i = 0; i < src.length; i++) target[i] = mergePart(target[i], src[i]);
    return target;
  }
  if (!isPartObject(src)) return src;
  if (Object.hasOwn(src, PART_AT)) {
    const out = Array.isArray(target) ? target : [];
    for (const [i, v] of Object.entries(src[PART_AT])) out[i] = mergePart(out[i], v);
    return out;
  }
  const out = isPartObject(target) ? target : {};
  for (const [k, v] of Object.entries(src)) out[k] = mergePart(out[k], v);
  return out;
}

// A chunk holds `size` pages in the story's order, and its files are named by its number in three digits.
export const chunkOf = (i, size) => Math.floor(i / size);
export const chunkName = n => String(n).padStart(3, '0');
export const langPart = lang => `lang/${lang}`;
export const chunkParts = (n, lang) => [`chunk/${chunkName(n)}`, `chunk/${chunkName(n)}.${lang}`];
// The glossary stands after the story's last page, at an index no page has. Its entries are in two parts of their
// own, one of them per language.
export const GLOSSARY = 1e9;
export const glossaryParts = lang => ['glossary', `glossary.${lang}`];
// the parts page i needs in a language. The overview, i below 0, needs the language's file alone.
export const partsFor = (lang, i, size) => i < 0 ? [langPart(lang)] : i === GLOSSARY ? [langPart(lang), ...glossaryParts(lang)] : [langPart(lang), ...chunkParts(chunkOf(i, size), lang)];

// The chunks to fetch ahead once page i of count is shown: the next chunk from a chunk's second page on, and the
// one before on a step back that lands before a chunk's last page. The overview fetches the first chunk.
export function chunksAhead(i, count, size, back = false) {
  if (count < 1) return [];
  if (i < 0) return [0];
  if (i === GLOSSARY) return [];
  const c = chunkOf(i, size), at = i % size, last = chunkOf(count - 1, size), out = [];
  if (at >= 1 && c < last) out.push(c + 1);
  if (back && at <= size - 2 && c > 0) out.push(c - 1);
  return out;
}

// The page's two states. shown is the language and page on the screen, wanted the ones the reader asked for last.
// whole says the shown page's parts have merged: a page opens with its text in the HTML before its parts arrive.
export function partState({ lang, cur, size, count }) {
  return { size, count, shown: { lang, cur }, want: { lang, cur }, whole: false, back: false, have: new Set(), asked: new Set(), later: new Set() };
}

// One event against the state, which it changes. An event is { type: 'start' }, { type: 'ask', lang, cur } with
// either left out to keep it, { type: 'load', names } for parts asked for by name, { type: 'part', name } for a part
// that merged, or { type: 'fail', name } for one that did not load. Returns what the page does next:
//   load     the parts to ask for now
//   ahead    the parts to ask for with a load event once the page is idle. Until then they are not on their way, so
//            a page that needs one sooner asks for it at once.
//   draw     { lang, cur, first } to draw, or null. first says the page on the screen became whole and stays.
//   waiting  the reader asked for another page or language, and it lacks a part
//   lost     a failed part was one the wanted page needs: wanted is the shown state again
// An older request that completes after a newer one draws nothing, since only wanted is ever drawn.
export function partStep(s, ev) {
  const load = [], ahead = [];
  const ask = names => { for (const n of names) if (!s.have.has(n) && !s.asked.has(n)) { s.asked.add(n); s.later.delete(n); load.push(n); } };
  const askLater = names => { for (const n of names) if (!s.have.has(n) && !s.asked.has(n) && !s.later.has(n)) { s.later.add(n); ahead.push(n); } };
  const needs = () => partsFor(s.want.lang, s.want.cur, s.size);
  let lost = false;
  if (ev.type === 'ask') {
    const cur = ev.cur ?? s.want.cur;
    s.back = cur === s.want.cur - 1;
    s.want = { lang: ev.lang ?? s.want.lang, cur };
  }
  if (ev.type === 'load') ask(ev.names);
  if (ev.type === 'part') { s.have.add(ev.name); s.asked.delete(ev.name); s.later.delete(ev.name); }
  if (ev.type === 'fail') {
    s.asked.delete(ev.name);
    if (needs().includes(ev.name)) { lost = true; s.want = { ...s.shown }; }
  }
  if (!lost) ask(needs());
  const ready = needs().every(n => s.have.has(n));
  const moved = s.want.lang !== s.shown.lang || s.want.cur !== s.shown.cur;
  let draw = null;
  if (ready && (moved || !s.whole)) {
    draw = { ...s.want, first: !moved };
    s.shown = { ...s.want }; s.whole = true;
    for (const c of chunksAhead(s.shown.cur, s.count, s.size, s.back)) askLater(chunkParts(c, s.shown.lang));
  }
  return { load, ahead, draw, waiting: !ready && (s.want.lang !== s.shown.lang || s.want.cur !== s.shown.cur), lost };
}
