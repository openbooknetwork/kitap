// The glossary: a word bound to an entry of content/shared/glossary/, the story's glossary after its last page, its
// parts of the bundle, and what the build refuses. On a copy of example/, with the test engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, check, checkTranslation, i18n } from '../src/index.mjs';
import { joinBundle } from '../src/split.mjs';
import { GLOSSARY, partsFor, partState, partStep, chunksAhead } from '../src/parts.mjs';
import plain from './engines/plain.mjs';

const EXAMPLE = fileURLToPath(new URL('../example/', import.meta.url));
const quiet = () => {};
const copy = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kitap-')); fs.cpSync(EXAMPLE, root, { recursive: true }); return root; };
const make = (root, opts = {}) => build({ root, log: quiet, engine: plain, localAssets: true, ...opts });
const read = (root, f) => fs.readFileSync(path.join(root, f), 'utf8');
const write = (root, f, text) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
const has = (root, f) => fs.existsSync(path.join(root, f));
const buildOf = root => read(root, 'dist/first-story/index.html').match(/src="([0-9a-f]{10})\/core\.js"/)[1];
const partsOf = root => {
  const dir = path.join(root, 'dist', 'first-story', buildOf(root)), parts = {};
  const run = f => new Function('KITAP_PART', `${fs.readFileSync(path.join(dir, f), 'utf8')}; return typeof BUNDLE === 'undefined' ? null : BUNDLE;`)((name, data) => { parts[name] = data; });
  const core = run('core.js');
  for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.js') && f !== 'core.js')) run(f);
  return { core, parts };
};
const PAGE = 'content/first-story/pages', ENTRY = 'content/shared/glossary';
// the example with two entries, one bound on each page, the first under two different words
const withGlossary = () => {
  const root = copy();
  write(root, `${PAGE}/010-one/text/en.md`, 'The [apple](@apple) is red. A [pippin](#apple-kind) is one, and pippins keep well.\n');
  write(root, `${PAGE}/020-two/text/en.md`, 'A second page, with a [cart](#cart).\n');
  write(root, `${ENTRY}/apple-kind/entry.yaml`, 'title: Pippin\nsources: ["A book of apples."]\n');
  write(root, `${ENTRY}/apple-kind/text/en.md`, 'An apple grown from a pip.\n\nIt keeps through the winter.\n');
  write(root, `${ENTRY}/wheels/cart/entry.yaml`, 'title: Cart\n');
  write(root, `${ENTRY}/wheels/cart/text/en.md`, 'Two wheels and a horse.\n');
  return root;
};

test('a story that binds no word has no glossary, in its bundle, its files or its contents', async () => {
  const root = copy();
  await make(root);
  const { core, parts } = partsOf(root);
  assert.equal(core.glossary, undefined);
  assert.deepEqual(Object.keys(parts).filter(n => n.startsWith('glossary')), []);
  assert.ok(!has(root, 'dist/first-story/en/glossary/index.html'));
  const html = read(root, 'dist/first-story/en/two/index.html');
  assert.ok(!html.includes('data-page="glossary"') && !html.includes('class="term"'));
  assert.ok(html.includes('<nav class="terms" id="terms" hidden></nav>') && html.includes('<body>'), 'the shell holds its empty list of terms');
});

test('a bound word links its entry, and the story gets a glossary after its last page', async () => {
  const root = withGlossary();
  await make(root);
  const one = read(root, 'dist/first-story/en/one/index.html'), two = read(root, 'dist/first-story/en/two/index.html');
  assert.ok(one.includes('<a class="term" href="en/glossary/#term-apple-kind" data-term="apple-kind">pippin</a>'), 'the word as the text writes it');
  assert.ok(one.includes('<span class="place" data-thing="apple" tabindex="0">apple</span>'), 'the engine\'s link is as it was');
  assert.ok(one.includes('<a class="pg gl" href="en/glossary/" data-page="glossary">Glossary</a>'), 'the contents list ends with the glossary');
  assert.ok(two.includes('<a href="en/glossary/" data-page="glossary">Next: Glossary</a>'), 'the last page leads to it without the script');
  assert.ok(!two.includes('glossary.js'), 'a page does not wait for the glossary');

  const g = read(root, 'dist/first-story/en/glossary/index.html');
  assert.ok(g.includes('<body data-view="glossary">'));
  assert.ok(g.includes('const ROUTE = {"lang":"en","glossary":true};'));
  assert.ok(g.includes('<title>Glossary - The first story</title>'));
  assert.ok(g.includes('aria-current="page">Glossary</a>'));
  const cart = g.indexOf('id="term-cart"'), pippin = g.indexOf('id="term-apple-kind"');
  assert.ok(cart > 0 && pippin > cart, 'every entry under its anchor, by title');
  assert.ok(g.includes('<h2>Pippin</h2><p>An apple grown from a pip.</p>') && g.includes('<li dir="auto">A book of apples.</li>'));
  assert.ok(g.includes('<h3>First appears on</h3><ul class="appears"><li><a href="en/one/" data-page="0">One</a></li></ul>'));
  assert.ok(g.includes('<a class="pg" href="en/glossary/#term-cart" data-gterm="cart">Cart</a>'), 'the list of terms');
  const id = buildOf(root);
  for (const part of ['glossary', 'glossary.en']) assert.ok(g.includes(`<link rel="preload" as="script" href="${id}/${part}.js">`), `the glossary preloads ${part}`);
  assert.ok(!g.includes(`href="${id}/chunk/`), 'and no chunk of pages');

  const { core, parts } = partsOf(root);
  assert.deepEqual(core.glossary, { count: 2 }, 'the core keeps the count');
  assert.deepEqual(parts.glossary, { glossary: { entries: { 'apple-kind': { pages: [0] }, cart: { pages: [1] } } } });
  assert.equal(parts['glossary.en'].glossary.entries.cart.title.en, 'Cart');
  assert.ok(!JSON.stringify(parts['lang/en']).includes('Two wheels'), 'an entry\'s text is in no file a page waits for');
  const B = joinBundle(core, Object.values(parts));
  assert.equal(B.glossary.entries['apple-kind'].html.en, '<p>An apple grown from a pip.</p>\n<p>It keeps through the winter.</p>\n');
  assert.deepEqual(B.glossary.entries['apple-kind'].sources.en, ['A book of apples.']);
  assert.equal(B.pages[0].terms, undefined, 'a page carries no list of its terms');

  const md = read(root, 'dist/first-story/en.md');
  assert.ok(md.includes('A pippin is one, and pippins keep well.'), 'the Markdown writes a bound word alone');
  assert.ok(md.includes('## Glossary\n\n### Cart\n\nTwo wheels and a horse.\n\n### Pippin\n\nAn apple grown from a pip.'));
  assert.ok(md.includes('Sources:\n\n- A book of apples.'));
  assert.deepEqual(check({ root, story: 'first-story', engine: plain, log: quiet }), []);
});

test('a bound word whose entry is not written yet waits, and a strict build stops on it', async () => {
  const root = withGlossary(), lines = [];
  fs.rmSync(path.join(root, ENTRY, 'wheels'), { recursive: true });
  fs.rmSync(path.join(root, ENTRY, 'apple-kind/text/en.md'));
  await make(root, { log: l => lines.push(l) });
  assert.ok(lines.some(l => l.includes('glossary entry "cart" waits for its folder')));
  assert.ok(lines.some(l => l.includes('glossary entry "apple-kind" waits for its text')));
  assert.ok(read(root, 'dist/first-story/en/glossary/index.html').includes('ENTRY PLACEHOLDER'));
  const said = [];
  assert.deepEqual(check({ root, story: 'first-story', engine: plain, log: l => said.push(l) }), []);
  assert.equal(said.filter(l => l.startsWith('waiting: glossary entry')).length, 2);
  await assert.rejects(make(root, { strict: true, noStore: true }), /binds a word to "cart"|text\/en\.md is missing/);
});

test('the build refuses what a glossary cannot hold', async () => {
  const bad = async (change, message) => { const root = withGlossary(); change(root); await assert.rejects(make(root), message); };
  await bad(root => write(root, `${ENTRY}/wheels/cart/text/en.md`, 'See the [apple](@apple).\n'), /an entry is on no page/);
  await bad(root => write(root, `${ENTRY}/apple-kind/text/en.md`, 'Carried in a [cart](#cart).\n'), /an entry binds no other entry/);
  await bad(root => write(root, `${PAGE}/020-two/text/en.md`, 'A [red [cart](#cart)](@apple).\n'), /one link stands inside the text of another/);
  await bad(root => write(root, `${PAGE}/020-two/text/en.md`, 'A [cart](#Cart).\n'), /an entry's id is lowercase/);
  await bad(root => write(root, `${PAGE}/020-two/text/en.md`, 'A [cart](#cart), a [dray](#dray), a [wain](#wain) and a [wagon](#wagon).\n'), /binds 4 words to glossary entries, and a page binds 3 at most/);
  await bad(root => write(root, `${PAGE}/020-two/text/en.md`, 'A [cart](#cart) of [pippins](#apple-kind).\n'), /binds a word to "apple-kind", which the page "one" before it binds already/);
  await bad(root => write(root, `${PAGE}/020-two/text/en.md`, 'A [cart](#cart) and a [dray](#cart).\n'), /binds "cart" a second time on this page/);
  await bad(root => write(root, `${ENTRY}/wheels/cart/entry.yaml`, 'title: Cart\naliases: [wagon]\n'), /entry\.yaml/);
  await bad(root => write(root, `${ENTRY}/more/cart/entry.yaml`, 'title: Cart\n'), /have one name/);
  await bad(root => fs.renameSync(path.join(root, PAGE, '020-two'), path.join(root, PAGE, '020-glossary')), /the page id "glossary" is the address of the story's glossary/);
});

test('an entry shows in every language of the story, and a translation binds what its source binds', async () => {
  const root = withGlossary(), lines = [];
  write(root, 'content/first-story/story.yaml', read(root, 'content/first-story/story.yaml').replace('languages: [en]', 'languages: [en, tr]'));
  write(root, `${PAGE}/010-one/text/tr.md`, '[Elma](@apple) kırmızıdır. [Çekirdek elması](#apple-kind) da öyle.\n');
  write(root, `${PAGE}/020-two/text/tr.md`, 'İkinci sayfa, bir [arabayla](#cart).\n');
  write(root, `${ENTRY}/apple-kind/text/tr.md`, 'Çekirdekten yetişen elma.\n\nKışı çıkarır.\n');
  write(root, `${ENTRY}/apple-kind/i18n/tr.yaml`, 'entry:\n  title: Çekirdek elması\n');
  await make(root, { log: l => lines.push(l) });
  const g = read(root, 'dist/first-story/tr/glossary/index.html');
  assert.ok(g.includes('<h2>Çekirdek elması</h2><p>Çekirdekten yetişen elma.</p>'));
  assert.ok(g.includes('<div lang="en" dir="ltr"><p>Two wheels and a horse.</p>'), 'an entry without a text shows its default language');
  assert.ok(lines.some(l => l.includes('glossary entry "cart" has no tr text')));
  assert.ok(read(root, 'dist/first-story/tr/two/index.html').includes('href="tr/glossary/#term-cart"'));

  // the catalogue, the stamps and the work list of an entry sit in its folder
  i18n({ root, lang: 'tr', story: 'first-story', engine: plain, log: quiet });
  assert.ok(read(root, `${ENTRY}/wheels/cart/i18n/tr.yaml`).includes('title:'));
  write(root, `${ENTRY}/wheels/cart/text/tr.md`, 'İki teker ve bir at.\n');
  write(root, `${ENTRY}/wheels/cart/i18n/tr.yaml`, 'entry:\n  title: Araba\n');
  i18n({ root, lang: 'tr', story: 'first-story', engine: plain, log: quiet, stamp: true });
  assert.match(read(root, `${ENTRY}/wheels/cart/i18n/stamps/tr.yaml`), /pages:\n\s+text: \[/);
  write(root, `${ENTRY}/wheels/cart/text/en.md`, 'Two wheels and an ox.\n');
  i18n({ root, lang: 'tr', story: 'first-story', engine: plain, log: quiet, stale: true });
  const stale = read(root, '.cache/kitap/stale/first-story/tr.yaml');
  assert.ok(stale.includes('content/shared/glossary/wheels/cart/text/tr.md') && stale.includes('Two wheels and an ox.'));

  // the check holds a translation to the entries its source binds, as a set
  const problems = () => checkTranslation({ root, lang: 'tr', story: 'first-story', engine: plain });
  assert.deepEqual(problems().filter(p => p.includes('glossary ids')), [], 'pippin twice in en and once in tr is one entry');
  write(root, `${ENTRY}/apple-kind/text/tr.md`, 'Çekirdekten yetişen elma.\n');
  assert.ok(problems().some(p => p.startsWith('content/shared/glossary/apple-kind: 1 paragraph')), 'an entry\'s text is held to its source');
  write(root, `${PAGE}/020-two/text/tr.md`, 'İkinci sayfa, bağsız.\n');
  assert.ok(problems().some(p => p.includes('glossary ids none, the en text has cart')));
  write(root, `${PAGE}/020-two/text/tr.md`, 'İkinci sayfa, bir [elmayla](#apple-kind) ve bir [arabayla](#cart).\n');
  await assert.rejects(make(root), /text\/tr\.md: binds a word to "apple-kind", which the en text does not bind/);
});

test('the glossary needs its own two parts and no chunk, and a step to it and back draws as a page does', () => {
  assert.deepEqual(partsFor('en', GLOSSARY, 3), ['lang/en', 'glossary', 'glossary.en']);
  assert.deepEqual(chunksAhead(GLOSSARY, 7, 3), []);
  const s = partState({ lang: 'en', cur: 6, size: 3, count: 7 });
  partStep(s, { type: 'start' });
  for (const name of ['lang/en', 'chunk/002', 'chunk/002.en']) partStep(s, { type: 'part', name });
  const to = partStep(s, { type: 'ask', cur: GLOSSARY });
  assert.deepEqual(to.load, ['glossary', 'glossary.en']);
  assert.ok(to.waiting && !to.draw);
  partStep(s, { type: 'part', name: 'glossary' });
  assert.deepEqual(partStep(s, { type: 'part', name: 'glossary.en' }).draw, { lang: 'en', cur: GLOSSARY, first: false });
  assert.deepEqual(partStep(s, { type: 'ask', cur: 6 }).draw, { lang: 'en', cur: 6, first: false });
  assert.deepEqual(partStep(s, { type: 'ask', lang: 'tr', cur: GLOSSARY }).load, ['lang/tr', 'glossary.tr']);
});

test('an entry\'s change rebuilds the stories that show it, and its folder is in their record', async () => {
  const root = withGlossary();
  await make(root, { localAssets: true });
  const built = JSON.parse(read(root, 'dist/.kitap-build.json')).built[0];
  assert.deepEqual(built.shared, ['content/shared/glossary/apple-kind', 'content/shared/glossary/wheels/cart']);
  write(root, `${ENTRY}/wheels/cart/text/en.md`, 'Two wheels and an ox.\n');
  await make(root, { localAssets: true });
  assert.notEqual(JSON.parse(read(root, 'dist/.kitap-build.json')).built[0].hash, built.hash);
});

test('a bracket left open in prose is not a link inside a link, and a link inside a link is', async () => {
  const { NESTED } = await import('../src/sozluk.mjs');
  assert.equal(NESTED.test('the interval [0, 1) holds, and the [slope](@m) grows'), false);
  assert.equal(NESTED.test('an open [ here\n\nand a [word](#cart) later'), false);
  assert.equal(NESTED.test('[the [cart](#cart) road](@rome)'), true);
});

test('binding a word to an entry leaves the stamp of its paragraph, and a changed word does not', async () => {
  const { stampOf } = await import('../src/stamps.mjs');
  const plainText = 'The Romans fit their ships with the corvus, a boarding bridge.';
  assert.equal(stampOf('The Romans fit their ships with the [corvus](#corvus), a boarding bridge.'), stampOf(plainText));
  assert.notEqual(stampOf('The Romans fit their ships with the [raven](#corvus), a boarding bridge.'), stampOf(plainText));
  assert.notEqual(stampOf('The Romans sail to [Lipara](@lipara).'), stampOf('The Romans sail to Lipara.'));
});

test('an entry names an image by a name of its own, and the glossary\'s images.yaml gives its folder or none', async () => {
  const root = withGlossary();
  write(root, `${ENTRY}/apple-kind/text/en.md`, 'An apple grown from a pip.\n\n@image pippin-tree\n');
  await make(root);
  assert.ok(read(root, 'dist/first-story/en/glossary/index.html').includes('Image placeholder: pippin-tree'), 'a name with no image waits');
  write(root, `${ENTRY}/images.yaml`, '"pippin-tree": none\n');
  await make(root);
  assert.ok(!read(root, 'dist/first-story/en/glossary/index.html').includes('pippin-tree'), 'a name given none takes its line out');
  write(root, `${ENTRY}/images.yaml`, '"pippin-tree": no-such-folder-3f9a1c\n');
  await assert.rejects(make(root), /unknown image "no-such-folder-3f9a1c"/);
});
