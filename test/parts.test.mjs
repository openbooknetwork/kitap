// A story's bundle in parts: the split and the merge that undoes it, which chunks a page asks for, the page's two
// states, and what the build, the pages and the Worker make of them. On a copy of example/ with seven pages in two
// languages, so the story has three chunks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { build, deploy } from '../src/index.mjs';
import { READY_BUDGET } from '../src/build.mjs';
import { mergePart, chunksAhead, partsFor, partState, partStep } from '../src/parts.mjs';
import { splitBundle, joinBundle, checkSplit, partFiles, CHUNK } from '../src/split.mjs';
import { cacheFor, site } from '../src/worker.mjs';
import plain from './engines/plain.mjs';

const EXAMPLE = fileURLToPath(new URL('../example/', import.meta.url));
const quiet = () => {};
const read = (root, f) => fs.readFileSync(path.join(root, f), 'utf8');
const edit = (root, file, from, to) => fs.writeFileSync(path.join(root, file), read(root, file).replace(from, to));
// example/ with seven pages, in English and with Turkish asked for
function sevenPages() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kitap-parts-'));
  fs.cpSync(EXAMPLE, root, { recursive: true });
  for (const n of ['030-three', '040-four', '050-five', '060-six', '070-seven']) fs.cpSync(path.join(root, 'content/first-story/pages/020-two'), path.join(root, 'content/first-story/pages', n), { recursive: true });
  edit(root, 'content/first-story/story.yaml', 'languages: [en]', 'languages: [en, tr]');
  edit(root, 'site.yaml', 'languages: [en]', 'languages: [en, tr]');
  return root;
}
const make = (root, opts = {}) => build({ root, log: quiet, engine: plain, localAssets: true, ...opts });
const buildOf = root => read(root, 'dist/first-story/index.html').match(/src="([0-9a-f]{10})\/core\.js"/)[1];
// the files of a build's folder, run as a browser runs them
function partsOf(root) {
  const dir = path.join(root, 'dist/first-story', buildOf(root)), parts = {};
  const run = f => new Function('KITAP_PART', `${fs.readFileSync(path.join(dir, f), 'utf8')}; return typeof BUNDLE === 'undefined' ? null : BUNDLE;`)((name, data) => { parts[name] = data; });
  const core = run('core.js');
  for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.js') && f !== 'core.js')) run(f);
  return { core, parts };
}
// a bundle with every shape the split meets: texts in objects and in arrays, arrays in arrays, real nulls, an
// object with one key more than the languages, and the engine's shared data
const SAMPLE = {
  id: 's', languages: ['en', 'tr'], defaultLanguage: 'en', engine: 'plain',
  ui: { en: { name: 'English', dir: 'ltr', prev: 'Prev' }, tr: { name: 'Türkçe', dir: 'ltr', prev: 'Önceki' } },
  title: { en: 'Title', tr: 'Başlık' }, summary: {}, credits: [{ en: 'one', tr: 'bir' }, 'plain', null],
  images: { a: { src: 'a.jpg', caption: { en: 'It\'s a "cap" \\  ', tr: 'alt' } }, b: { src: 'b.jpg', caption: { en: 'B', tr: 'B' } } },
  pages: [0, 1, 2, 3].map(i => ({ id: `p${i}`, when: i ? { from: '1066' } : null, title: { en: `t${i}`, tr: `b${i}` }, date: { en: '', tr: '' },
    html: { en: `<p>${i}</p>`, tr: `<p>b${i}</p>` }, sources: { en: [], tr: ['kaynak'] }, card: null,
    plain: { note: null, camera: null, things: [{ id: 1, name: { en: 'n', tr: 'm' } }, null, { en: 'x', tr: 'y' }], rows: [[{ en: 'a', tr: 'b' }], [1, 2]], label: { en: 'L', tr: 'E', rank: 2 } } })),
  tree: [{ type: 'group', id: 'g', title: { en: 'G', tr: 'Ğ' }, children: [{ type: 'page', index: 0 }] }],
  plain: { tint: null, land: { big: [[1, 2], [3, 4]] }, labels: [{ en: 'a', tr: 'b', rank: 1 }], names: { en: 'one', tr: 'bir' }, overview: { camera: null } },
};
const orders = list => { const out = [list, list.toReversed()]; for (let k = 1; k < list.length; k++) out.push([...list.slice(k), ...list.slice(0, k)]); return out; };

test('a bundle splits into a core, a file per language, chunks and the engine\'s base, and they merge back in any order', () => {
  const split = splitBundle(SAMPLE, { deferred: ['land', 'labels'], shown: { a: [3] } });
  checkSplit(SAMPLE, split);
  const { core, parts } = split;
  assert.deepEqual([...parts.keys()], ['lang/en', 'lang/tr', 'chunk/000', 'chunk/000.en', 'chunk/000.tr', 'chunk/001', 'chunk/001.en', 'chunk/001.tr', 'base']);
  for (const order of orders([...parts.values()])) assert.deepEqual(joinBundle(core, order), SAMPLE);
  // the core holds no text of a language but each language's own name, and every page by its id and when
  assert.deepEqual(core.ui, { en: { name: 'English', dir: 'ltr' }, tr: { name: 'Türkçe', dir: 'ltr' } });
  assert.deepEqual(core.pages, [{ id: 'p0', when: null }, { id: 'p1', when: { from: '1066' } }, { id: 'p2', when: { from: '1066' } }, { id: 'p3', when: { from: '1066' } }]);
  assert.ok(!JSON.stringify(core).includes('Başlık') && !JSON.stringify(core).includes('Title'));
  assert.deepEqual(core.plain, { tint: null, overview: { camera: null } }, 'the deferred keys and the texts are out of the core');
  // a language's file has that language alone
  assert.equal(parts.get('lang/en').title.en, 'Title');
  assert.ok(!JSON.stringify(parts.get('lang/en')).includes('"tr"'));
  assert.deepEqual(parts.get('lang/tr').pages['@'][3], { title: { tr: 'b3' }, date: { tr: '' } });
  // a chunk has its pages' fields without a language, the real nulls among them, and its texts go by language
  const page = parts.get('chunk/001').pages['@'][3];
  assert.equal(page.card, null); assert.equal(page.plain.note, null); assert.equal(page.plain.camera, null);
  assert.deepEqual(page.plain.things, [{ id: 1 }, null, null], 'a text that moved out of an array leaves a null');
  assert.deepEqual(page.plain.label, { en: 'L', tr: 'E', rank: 2 }, 'an object with one key more than the languages stays whole');
  assert.deepEqual(parts.get('chunk/001.tr').pages['@'][3].plain.things, { '@': { 0: { name: { tr: 'm' } }, 2: { tr: 'y' } } });
  assert.deepEqual(parts.get('chunk/001.tr').pages['@'][3].plain.rows, { '@': { 0: { '@': { 0: { tr: 'b' } } } } });
  // an image only page texts show has its caption in those pages' chunk, another in the language's file
  assert.equal(parts.get('chunk/001.en').images.a.caption.en, SAMPLE.images.a.caption.en);
  assert.equal(parts.get('lang/en').images.b.caption.en, 'B');
  assert.ok(!parts.get('lang/en').images.a && !parts.get('chunk/000.en').images);
  assert.deepEqual(parts.get('base'), { plain: { land: SAMPLE.plain.land, labels: SAMPLE.plain.labels } }, 'the base has the deferred keys whole');
});

test('the files of a split run as scripts and merge back, and their folder is named by their content', () => {
  const hash = text => crypto.createHash('sha256').update(text).digest('hex');
  const split = splitBundle(SAMPLE, { deferred: ['land'] }), { id, files, sizes } = partFiles(split, hash);
  assert.match(id, /^[0-9a-f]{10}$/);
  const parts = [], core = new Function(`${files['core.js']}; return BUNDLE;`)();
  for (const [f, text] of Object.entries(files)) if (f !== 'core.js') new Function('KITAP_PART', text)((name, data) => { assert.equal(`${name}.js`, f); parts.push(data); });
  assert.deepEqual(joinBundle(core, parts), SAMPLE);
  assert.ok(sizes.core > 0 && sizes['chunk/000.en'] > 0 && sizes.base > 0);
  const other = partFiles(splitBundle({ ...SAMPLE, title: { en: 'Other', tr: 'Başka' } }, { deferred: ['land'] }), hash);
  assert.notEqual(other.id, id, 'a change to one text gives the files a new folder');
  assert.throws(() => splitBundle({ ...SAMPLE, plain: { '@': 1 } }), /holds a key "@"/);
});

test('mergePart keeps a real null, fills a null a text left, and takes an array whole', () => {
  assert.deepEqual(mergePart({ a: 1 }, { b: null }), { a: 1, b: null });
  assert.deepEqual(mergePart({ list: [null, 'x'] }, { list: { '@': { 0: { en: 'a' } } } }), { list: [{ en: 'a' }, 'x'] });
  assert.deepEqual(mergePart({ list: [{ en: 'a' }] }, { list: [null] }), { list: [{ en: 'a' }] }, 'the null of the array does not undo the text');
  assert.deepEqual(mergePart({}, { list: { '@': { 1: { n: { en: 'a' } } } } }).list[1], { n: { en: 'a' } });
  assert.deepEqual(mergePart(mergePart({}, { list: { '@': { 1: { n: { en: 'a' } } } } }), { list: [{ id: 0 }, { id: 1 }] }), { list: [{ id: 0 }, { id: 1, n: { en: 'a' } }] });
  const whole = [[1, 2], [3, 4]];
  assert.equal(mergePart({}, { coords: whole }).coords, whole, 'an array nothing was merged into is not copied');
});

test('a page asks for the next chunk from its chunk\'s second page, and for the one before on a step back', () => {
  // seven pages in chunks of three: pages 0 1 2, 3 4 5, 6
  const ahead = (i, back) => chunksAhead(i, 7, 3, back);
  const table = [
    [-1, false, [0]], [0, false, []], [1, false, [1]], [2, false, [1]], [3, false, []], [4, false, [2]], [5, false, [2]], [6, false, []],
    [5, true, [2]], [4, true, [2, 0]], [3, true, [0]], [2, true, [1]], [1, true, [1]], [0, true, []], [6, true, [1]],
  ];
  for (const [i, back, want] of table) assert.deepEqual(ahead(i, back), want, `page ${i}${back ? ' on a step back' : ''}`);
  assert.deepEqual(chunksAhead(-1, 0, 3), [], 'a story with no pages asks for none');
  assert.deepEqual(partsFor('en', -1, 3), ['lang/en']);
  assert.deepEqual(partsFor('tr', 4, 3), ['lang/tr', 'chunk/001', 'chunk/001.tr']);
});

// runs events against a state and gives what each step asked the page to do
function run(start, events) {
  const s = partState({ size: 3, count: 7, ...start });
  return { s, steps: events.map(ev => { const r = partStep(s, ev); return { ...r, shown: { ...s.shown } }; }) };
}
const part = name => ({ type: 'part', name });

test('the page a reader opens is whole once its three parts have merged, in any order, and then fetches ahead', () => {
  for (const order of orders(['lang/en', 'chunk/001', 'chunk/001.en'])) {
    const { s, steps } = run({ lang: 'en', cur: 4 }, [{ type: 'start' }, ...order.map(part)]);
    assert.deepEqual(steps[0].load, ['lang/en', 'chunk/001', 'chunk/001.en']);
    assert.deepEqual(steps.slice(0, 3).map(x => x.draw), [null, null, null]);
    assert.deepEqual(steps[3].draw, { lang: 'en', cur: 4, first: true }, 'first: the text on the screen stays');
    assert.deepEqual(steps[3].ahead, ['chunk/002', 'chunk/002.en']);
    assert.ok(steps.every(x => !x.waiting), 'the page the reader opened never shows the loading line');
    assert.ok(s.whole);
  }
  // the overview needs its language's file alone, and fetches the first chunk
  const { steps } = run({ lang: 'tr', cur: -1 }, [{ type: 'start' }, part('lang/tr')]);
  assert.deepEqual(steps[0].load, ['lang/tr']);
  assert.deepEqual(steps[1].draw, { lang: 'tr', cur: -1, first: true });
  assert.deepEqual(steps[1].ahead, ['chunk/000', 'chunk/000.tr']);
});

test('a step inside a loaded chunk draws at once and asks for nothing', () => {
  const { steps } = run({ lang: 'en', cur: 3 }, [{ type: 'start' }, part('lang/en'), part('chunk/001'), part('chunk/001.en'), { type: 'ask', cur: 4 }, part('chunk/002'), part('chunk/002.en'), { type: 'ask', cur: 5 }]);
  assert.deepEqual(steps[3].ahead, [], 'the first page of a chunk fetches nothing ahead');
  assert.deepEqual(steps[4].draw, { lang: 'en', cur: 4, first: false });
  assert.deepEqual([steps[4].load, steps[4].ahead], [[], ['chunk/002', 'chunk/002.en']]);
  assert.deepEqual([steps[7].draw, steps[7].load, steps[7].ahead], [{ lang: 'en', cur: 5, first: false }, [], []], 'page 4 to page 5 asks for nothing');
});

test('a jump waits for its chunk, an older request draws nothing, and a change of language crosses a change of page', () => {
  const loaded = [{ type: 'start' }, part('lang/en'), part('chunk/000'), part('chunk/000.en')];
  // a jump to the last page, then to page 4 before the first chunk lands: only page 4 is drawn
  let { steps } = run({ lang: 'en', cur: 0 }, [...loaded, { type: 'ask', cur: 6 }, { type: 'ask', cur: 4 }, part('chunk/002'), part('chunk/002.en'), part('chunk/001'), part('chunk/001.en')]);
  assert.deepEqual(steps[4].load, ['chunk/002', 'chunk/002.en']);
  assert.ok(steps[4].waiting && !steps[4].draw);
  assert.deepEqual(steps[4].shown, { lang: 'en', cur: 0 }, 'the shown page stays whole while the jump waits');
  assert.deepEqual(steps[5].load, ['chunk/001', 'chunk/001.en']);
  assert.deepEqual(steps.slice(6, 9).map(x => x.draw), [null, null, null], 'the older request lands and draws nothing');
  assert.deepEqual(steps[9].draw, { lang: 'en', cur: 4, first: false });
  assert.ok(!steps[9].waiting);
  // a language, then a page of another chunk, before either lands: one draw, of both
  ({ steps } = run({ lang: 'en', cur: 0 }, [...loaded, { type: 'ask', lang: 'tr' }, { type: 'ask', cur: 3 }, part('chunk/000.tr'), part('lang/tr'), part('chunk/001.tr'), part('chunk/001')]));
  assert.deepEqual(steps[4].load, ['lang/tr', 'chunk/000.tr']);
  assert.deepEqual(steps[5].load, ['chunk/001', 'chunk/001.tr']);
  assert.deepEqual(steps.slice(4, 9).map(x => x.draw), [null, null, null, null, null]);
  assert.deepEqual(steps[9].draw, { lang: 'tr', cur: 3, first: false });
  // a language alone: the page is drawn again when the language's file and the chunk's text are both there
  ({ steps } = run({ lang: 'en', cur: 0 }, [...loaded, { type: 'ask', lang: 'tr' }, part('lang/tr'), part('chunk/000.tr')]));
  assert.deepEqual([steps[5].draw, steps[6].draw], [null, { lang: 'tr', cur: 0, first: false }]);
});

test('a reader who steps before the opened page is whole gets the page asked for, and a step back fetches the chunk before', () => {
  let { s, steps } = run({ lang: 'en', cur: 2 }, [{ type: 'start' }, part('lang/en'), { type: 'ask', cur: 3 }, part('chunk/000'), part('chunk/000.en'), part('chunk/001.en'), part('chunk/001')]);
  assert.ok(steps[2].waiting);
  assert.deepEqual(steps.slice(3, 6).map(x => x.draw), [null, null, null], 'the opened page is not drawn once the reader has left it');
  assert.deepEqual(steps[6].draw, { lang: 'en', cur: 3, first: false });
  assert.ok(s.whole);
  ({ steps } = run({ lang: 'en', cur: 5 }, [{ type: 'start' }, part('lang/en'), part('chunk/001'), part('chunk/001.en'), { type: 'ask', cur: 4 }]));
  assert.deepEqual(steps[4].ahead, ['chunk/000', 'chunk/000.en'], 'chunk 002 was asked for from page 5 already');
});

test('a part that fails puts the reader back on the shown page, and one fetched ahead is asked for again when needed', () => {
  const loaded = [{ type: 'start' }, part('lang/en'), part('chunk/000'), part('chunk/000.en')];
  let { s, steps } = run({ lang: 'en', cur: 1 }, [...loaded, { type: 'ask', cur: 6 }, { type: 'fail', name: 'chunk/002' }, { type: 'ask', cur: 6 }]);
  assert.ok(steps[5].lost && !steps[5].waiting);
  assert.deepEqual(s.shown, { lang: 'en', cur: 1 });
  assert.deepEqual(steps[6].load, ['chunk/002'], 'asked for again on the next request');
  // chunk 001 was fetched ahead from page 1 and failed: nothing is lost, and page 3 asks for it again
  ({ steps } = run({ lang: 'en', cur: 1 }, [...loaded, { type: 'load', names: ['chunk/001', 'chunk/001.en'] }, { type: 'fail', name: 'chunk/001' }, { type: 'ask', cur: 3 }]));
  assert.deepEqual(steps[3].ahead, ['chunk/001', 'chunk/001.en']);
  assert.deepEqual(steps[4].load, ['chunk/001', 'chunk/001.en'], 'the page is idle: the files fetched ahead are asked for');
  assert.ok(!steps[5].lost);
  assert.deepEqual(steps[6].load, ['chunk/001']);
  // a reader who steps on before the page is idle: the chunk fetched ahead is not on its way, so it is asked for now
  ({ steps } = run({ lang: 'en', cur: -1 }, [{ type: 'start' }, part('lang/en'), { type: 'ask', cur: 0 }, { type: 'load', names: ['chunk/000', 'chunk/000.en'] }]));
  assert.deepEqual(steps[1].ahead, ['chunk/000', 'chunk/000.en']);
  assert.deepEqual([steps[2].load, steps[2].waiting], [['chunk/000', 'chunk/000.en'], true]);
  assert.deepEqual(steps[3].load, [], 'and not a second time when the page is idle');
  // a part asked for by name, as an engine asks for its base
  ({ steps } = run({ lang: 'en', cur: 1 }, [...loaded, { type: 'load', names: ['base'] }, { type: 'load', names: ['base'] }]));
  assert.deepEqual([steps[4].load, steps[5].load], [['base'], []], 'a file is asked for once');
});

test('a build writes a story\'s bundle in parts that merge back to it, and each page preloads its own', async () => {
  const root = sevenPages(), lines = [];
  await make(root, { log: l => lines.push(l) });
  const id = buildOf(root), dir = `dist/first-story/${id}`;
  assert.ok(!fs.existsSync(path.join(root, 'dist/first-story/story.js')));
  const files = fs.readdirSync(path.join(root, dir), { recursive: true }).filter(f => f.endsWith('.js')).sort();
  assert.deepEqual(files, ['chunk/000.en.js', 'chunk/000.js', 'chunk/000.tr.js', 'chunk/001.en.js', 'chunk/001.js', 'chunk/001.tr.js', 'chunk/002.en.js', 'chunk/002.js', 'chunk/002.tr.js', 'core.js', 'lang/en.js', 'lang/tr.js']);
  assert.ok(lines.some(l => l.includes(`12 bundle files in ${id}/`)));
  const { core, parts } = partsOf(root), all = Object.values(parts), B = joinBundle(core, all);
  for (const order of orders(all)) assert.deepEqual(joinBundle(core, order), B);
  assert.equal(B.pages.length, 7);
  assert.ok(B.pages.every(p => p.html.en.includes('<p>') && p.html.tr && Array.isArray(p.sources.en) && p.plain.things));
  assert.equal(B.ui.tr.prev.length > 0, true);
  // the core has every page by id alone, and the fourth page's text is in the second chunk's English file alone
  assert.deepEqual(core.pages.map(p => Object.keys(p)), Array(7).fill(['id', 'when']));
  assert.deepEqual(Object.keys(parts['chunk/001.en'].pages['@']), ['3', '4', '5']);
  assert.deepEqual(Object.keys(parts['chunk/002'].pages['@']), ['6'], 'the last chunk holds what is left');
  assert.ok(!read(root, `${dir}/core.js`).includes(B.pages[3].html.en.slice(3, 30)));
  // the fifth page: the core and kitap.js wait for the page, its language and its chunk are preloaded, nothing else
  const html = read(root, 'dist/first-story/en/five/index.html');
  assert.ok(html.includes(`const KITAP_BUILD = {"id":"${id}","chunk":${CHUNK},"base":false};`));
  assert.ok(html.includes(`<script defer src="${id}/core.js"></script>`) && html.includes('<script defer src="../kitap.js?v='));
  assert.deepEqual([...html.matchAll(/<link rel="preload" as="script" href="([^"]+)">/g)].map(m => m[1]), [`${id}/lang/en.js`, `${id}/chunk/001.js`, `${id}/chunk/001.en.js`]);
  assert.ok(!/<script src=/.test(html), 'no script holds up the page');
  const preloads = f => [...read(root, f).matchAll(/rel="preload" as="script" href="([^"]+)"/g)].map(m => m[1]);
  // a story opens on its first page: the language's own address holds that page, parts and all, and names its address
  assert.deepEqual(preloads('dist/first-story/tr/index.html'), [`${id}/lang/tr.js`, `${id}/chunk/000.js`, `${id}/chunk/000.tr.js`]);
  const opening = read(root, 'dist/first-story/tr/index.html');
  assert.ok(opening.includes('const ROUTE = {"lang":"tr","page":"one"};') && !opening.includes('class="start"'), 'no page stands before the first, with a Start to press');
  assert.deepEqual(preloads('dist/first-story/index.html'), [], 'the bare address picks the language in the page');
  assert.deepEqual(preloads('dist/first-story/tr/seven/index.html'), [`${id}/lang/tr.js`, `${id}/chunk/002.js`, `${id}/chunk/002.tr.js`]);
  // kitap.js carries the merge and the state, as plain script
  const app = read(root, 'dist/kitap.js');
  assert.ok(app.includes('function mergePart(') && app.includes('function partStep(') && !/^export /m.test(app));
  new Function(`${app.slice(0, app.indexOf('// The story page.'))}`);
  // a build of the same content names the same folder, and a change to one text names another
  await make(root);
  assert.equal(buildOf(root), id);
  edit(root, 'content/first-story/pages/070-seven/text/en.md', /\n?$/, '\nOne more line.\n');
  await make(root);
  assert.notEqual(buildOf(root), id);
  assert.ok(!fs.existsSync(path.join(root, dir)), 'the folder of the build before is gone');
});

test('a strict build holds the split to the bundle, and stops on a page over the budget', async () => {
  const root = sevenPages();
  for (const n of ['010-one', '020-two', '030-three', '040-four', '050-five', '060-six', '070-seven']) fs.cpSync(path.join(root, 'content/first-story/pages', n, 'text/en.md'), path.join(root, 'content/first-story/pages', n, 'text/tr.md'));
  // text that gzip cannot shrink, more than the budget of it, on the sixth page
  const noise = crypto.randomBytes(READY_BUDGET).toString('base64').match(/.{1,80}/g).join(' ');
  fs.appendFileSync(path.join(root, 'content/first-story/pages/060-six/text/en.md'), `\n${noise}\n`);
  const lines = [];
  await make(root, { log: l => lines.push(l) });
  const warning = lines.find(l => l.includes('over the budget'));
  assert.match(warning, /warning: 3 of 7 pages are over the budget of 250 KB: (four|five|six) needs \d+ KB in en before its text works, its heaviest file is the (page|chunk text) at \d+ KB/);
  await assert.rejects(make(root, { strict: true, noStore: true }), /3 of 7 pages are over the budget of 250 KB/);
});

test('an image in a text loads when the reader nears it', async () => {
  const root = sevenPages();
  fs.appendFileSync(path.join(root, 'content/first-story/pages/010-one/text/en.md'), '\n@image harbour\n');
  await make(root);
  const html = read(root, 'dist/first-story/en/one/index.html');
  assert.match(html, /<figure><img loading="lazy" src="data:image\/svg\+xml[^"]*" alt="[^"]*" data-img="harbour">/);
});

test('an engine that starts late has its libraries and its script out of the page, in the list kitap.js loads after the page', async () => {
  const root = sevenPages(), late = { ...plain, client: { ...plain.client, late: true }, bundle: content => ({ ...plain.bundle(content), deferred: ['count'] }) };
  await make(root, { engine: late });
  const html = read(root, 'dist/first-story/en/two/index.html'), id = buildOf(root);
  assert.ok(!html.includes('src="../plain.js'), 'the engine\'s script is not a tag of the page');
  assert.match(html, /const KITAP_LATE = \[\{"src":"\.\.\/plain\.js\?v=[0-9a-f]{10}","module":false\}\];/);
  assert.ok(html.includes(`"base":true}`));
  const { core, parts } = partsOf(root);
  assert.deepEqual(core.plain, { tint: 'blue' });
  assert.deepEqual(parts.base, { plain: { count: 7 } });
  assert.ok(!html.includes(`${id}/base.js`), 'the base is no preload: it comes after the page has loaded');
});

test('the Worker keeps a story\'s bundle files for good and its pages for ten minutes', async () => {
  const forGood = 'public, max-age=31536000, immutable', short = 'public, max-age=600';
  for (const key of ['punic-wars/0a1b2c3d4e/core.js', 'punic-wars/0a1b2c3d4e/base.js', 'punic-wars/0a1b2c3d4e/lang/pt-BR.js', 'punic-wars/0a1b2c3d4e/chunk/012.js', 'punic-wars/0a1b2c3d4e/chunk/012.zh-Hans.js', 'vendor/maplibre-gl@5.0.0/maplibre-gl.js'])
    assert.equal(cacheFor(key), forGood, key);
  for (const key of ['punic-wars/en/cannae/index.html', 'punic-wars/index.html', 'kitap.js', 'harita.js', 'follows.js', 'punic-wars/en.md', 'punic-wars/0a1b2c3d4e/index.html', 'punic-wars/en/0a1b2c3d4e/core.js', 'assets/0a1b2c3d4e/core.js.map', 'punic-wars/0a1b2c3d4/core.js'])
    assert.equal(cacheFor(key), short, key);
  const bucket = { get: async key => key === 's/0a1b2c3d4e/chunk/000.en.js' ? { body: 'x', httpEtag: '"e"', httpMetadata: { contentType: 'text/javascript; charset=utf-8' } } : null };
  const res = await site().fetch(new Request('https://book.example.org/s/0a1b2c3d4e/chunk/000.en.js'), { SITE: bucket });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), forGood);
  const gone = await site().fetch(new Request('https://book.example.org/s/0000000000/chunk/000.en.js'), { SITE: bucket });
  assert.equal(gone.status, 404, 'a file of a build that is gone is a plain 404');
  assert.equal(gone.headers.get('cache-control'), short);
});

test('deploy puts a story\'s bundle files up before the pages that name them, and takes the last build\'s away', async () => {
  const root = sevenPages();
  fs.appendFileSync(path.join(root, 'site.yaml'), 'url: https://book.example.org/\nassets: { url: https://assets.example.org/, bucket: assets, endpoint: https://store.example.org }\npages: { bucket: site }\n');
  await make(root, { localAssets: false, noStore: true });
  const id = buildOf(root), put = [], objects = new Map([['first-story/0000000000/core.js', 'the build before'], ['first-story/0000000000/chunk/000.en.js', 'the build before']]);
  const md5 = body => crypto.createHash('md5').update(body).digest('hex');
  const writer = { list: async () => [...objects].map(([key, body]) => ({ key, etag: md5(body) })), put: async (k, body) => { put.push(k); objects.set(k, body); }, delete: async k => { objects.delete(k); } };
  const r = await deploy({ root, log: quiet, progress: quiet, writer });
  const lastPart = Math.max(...put.map((k, i) => k.startsWith(`first-story/${id}/`) ? i : -1)), firstPage = put.findIndex(k => k.endsWith('.html'));
  assert.equal(put.filter(k => k.startsWith(`first-story/${id}/`)).length, 12);
  assert.ok(lastPart < firstPage, 'every bundle file is in the bucket before the first page');
  assert.deepEqual(r.deleted, ['first-story/0000000000/chunk/000.en.js', 'first-story/0000000000/core.js']);
});
