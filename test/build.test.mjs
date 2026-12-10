// Builds a copy of example/ with the test engine and checks the output, then breaks the copy in the ways the build
// must catch. The map and every other engine test themselves through the same calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, check, checkTranslation, i18n, loadEngine } from '../src/index.mjs';
import { joinBundle } from '../src/split.mjs';
import plain from './engines/plain.mjs';
import yaml from 'js-yaml';

const EXAMPLE = fileURLToPath(new URL('../example/', import.meta.url));
const quiet = () => {};
const copy = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kitap-')); fs.cpSync(EXAMPLE, root, { recursive: true }); return root; };
const make = (root, opts = {}) => build({ root, log: quiet, engine: plain, localAssets: true, ...opts });
const read = (root, f) => fs.readFileSync(path.join(root, f), 'utf8');
// the bundle a story's files make together: the core its page names, with every part of its folder merged in
const buildOf = (root, story = 'first-story') => read(root, `dist/${story}/index.html`).match(/src="([0-9a-f]{10})\/core\.js"/)[1];
const partsOf = (root, story = 'first-story') => {
  const dir = path.join(root, 'dist', story, buildOf(root, story)), parts = {};
  const run = f => new Function('KITAP_PART', `${fs.readFileSync(path.join(dir, f), 'utf8')}; return typeof BUNDLE === 'undefined' ? null : BUNDLE;`)((name, data) => { parts[name] = data; });
  const core = run('core.js');
  for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.js') && f !== 'core.js')) run(f);
  return { core, parts };
};
const bundleOf = (root, story) => { const { core, parts } = partsOf(root, story); return joinBundle(core, Object.values(parts)); };
const edit = (root, file, from, to) => fs.writeFileSync(path.join(root, file), read(root, file).replace(from, to));

test('a book builds every page in every language with the engine in its viewport', async () => {
  const root = copy(), lines = [];
  const r = await make(root, { log: l => lines.push(l) });
  assert.deepEqual(r.stories.map(s => [s.id, s.pages]), [['first-story', 2]]);
  const B = bundleOf(root);
  assert.equal(B.engine, 'plain');
  assert.deepEqual(B.plain, { tint: 'blue', count: 2 });
  assert.deepEqual(B.pages[0].plain, { note: null, things: ['apple'] });
  assert.deepEqual(B.credits, ['The plain engine']);
  assert.deepEqual(B.site.ask, ['chatgpt', 'claude']);
  assert.equal(B.ui.en.hint, 'Just read.', 'the engine lays its strings over the book\'s');
  assert.equal(B.ui.en.prev, 'Prev');
  assert.equal(B.ui.en.network, 'Part of the {network}');
  const html = read(root, 'dist/first-story/en/one/index.html');
  assert.ok(html.includes('<script defer src="../plain.js?v=') && html.includes('<script defer src="../kitap.js?v='));
  for (const f of [html, read(root, 'dist/en/index.html')]) assert.ok(f.includes('id="network-menu" href="https://openbooknetwork.org/"'), 'every page links the network');
  assert.ok(html.includes('<span class="place" data-thing="apple" tabindex="0">apple</span>'), 'a link in the text takes the engine\'s attribute');
  assert.ok(fs.existsSync(path.join(root, 'dist/plain.js')) && fs.existsSync(path.join(root, 'dist/kitap.js')));
  assert.ok(fs.existsSync(path.join(root, 'dist/vendor/fonts.css')));
  assert.ok(read(root, 'dist/first-story/en.md').includes('# The first story'));
  assert.deepEqual(check({ root, story: 'first-story', engine: plain }), []);
});

test('credit: false in site.yaml leaves the kitap note out of the story and the main page', async () => {
  const root = copy();
  await make(root);
  assert.equal(bundleOf(root).site.credit, true);
  assert.ok(read(root, 'dist/en/index.html').includes('"credit":true'));
  fs.appendFileSync(path.join(root, 'site.yaml'), '\ncredit: false\n');
  await make(root);
  assert.equal(bundleOf(root).site.credit, false);
  assert.ok(read(root, 'dist/en/index.html').includes('"credit":false'));
});

test('every theme names red, blue, green, gold and on-accent, from accent and paper where a theme leaves them out', async () => {
  const root = copy();
  const plainSet = '{ paper: "#ffffff", paper2: "#eeeeee", sea: "#dddddd", ink: "#111111", ink2: "#555555", rule: "#cccccc", accent: "#aa0000", panel: "#fafafa", route: "#555555", border: "#777777" }';
  fs.appendFileSync(path.join(root, 'site.yaml'), `\nthemes:\n  bare: { light: ${plainSet}, dark: ${plainSet} }\n`);
  await make(root);
  const html = read(root, 'dist/first-story/en/one/index.html');
  assert.ok(html.includes('--red:#d1453b;--blue:#2a6bd1;--green:#2e8540;--gold:#b07a12;--on-accent:#f7f7f5;'), 'the cool theme gives its own hues');
  const bare = html.slice(html.indexOf(':root[data-palette="bare"]{'));
  assert.ok(bare.includes('--red:#aa0000;--blue:#aa0000;--green:#aa0000;--gold:#aa0000;--on-accent:#ffffff;'), 'a theme without hues draws in its accent');
});

test('levels in site.yaml give every story a level and group the main page by level, each level by title', async () => {
  const root = copy(), story = 'content/first-story/story.yaml';
  fs.appendFileSync(path.join(root, 'site.yaml'), '\nlevels: [beginner, advanced]\n');
  await assert.rejects(make(root), /first-story\/story\.yaml:? ?\n?.*level is missing, site\.yaml lists the levels beginner, advanced/s);
  fs.appendFileSync(path.join(root, story), '\nlevel: expert\n');
  await assert.rejects(make(root), /level is "expert", site\.yaml lists the levels beginner, advanced/);
  edit(root, story, 'level: expert', 'level: advanced');
  await make(root);
  const html = read(root, 'dist/en/index.html');
  assert.ok(html.includes('"levels":[{"id":"beginner","name":{"en":"Beginner"'), 'the main page knows the levels and their names');
  assert.ok(html.includes('"level":"advanced"'), 'a story card carries its level');
  assert.ok(html.includes('<li class="level">Advanced <small>1</small></li>'), 'the page lists a level that has stories under its name');
  assert.ok(!html.includes('<li class="level">Beginner'), 'a level with no story has no heading');
  fs.writeFileSync(path.join(root, 'site.yaml'), read(root, 'site.yaml').replace('levels: [beginner, advanced]', ''));
  await assert.rejects(make(root), /level is "advanced", and site\.yaml lists no levels/);
});

test('collections/<id>.yaml gives a list of the collections and a page per collection, in every language', async () => {
  const root = copy(), second = 'content/second-story/story.yaml', file = 'collections/010-two-tales.yaml';
  fs.cpSync(path.join(root, 'content/first-story'), path.join(root, 'content/second-story'), { recursive: true });
  edit(root, second, 'id: first-story', 'id: second-story');
  fs.appendFileSync(path.join(root, 'site.yaml'), '\nurl: https://book.example/\n');
  await make(root);
  assert.ok(read(root, 'dist/en/index.html').includes('"collections":null') && !fs.existsSync(path.join(root, 'dist/collections')), 'a book without collections has no page of them');
  fs.mkdirSync(path.join(root, 'collections'));
  const write = stories => fs.writeFileSync(path.join(root, file), `title: Two tales\nsummary: Both of them.\nstories: [${stories}]\n`);
  write('second-story, nowhere');
  await assert.rejects(make(root), /collections\/010-two-tales\.yaml: unknown story "nowhere", the stories are first-story, second-story/);
  write('second-story, second-story');
  await assert.rejects(make(root), /stories lists "second-story" twice/);
  // a collection's cover is the cover of one of its stories
  fs.writeFileSync(path.join(root, file), 'title: Two tales\ncover: nowhere\nstories: [second-story]\n');
  await assert.rejects(make(root), /cover names "nowhere", and a collection takes its cover from one of its stories: second-story/);
  edit(root, file, 'cover: nowhere', 'cover: second-story');
  await assert.rejects(make(root), /cover names "second-story", a story without a cover/);
  assert.match(check({ root, story: 'collections', engine: plain, log: quiet }).join('\n'), /cover names "second-story", a story without a cover/);
  write('second-story, first-story');
  fs.writeFileSync(path.join(root, 'collections/020-two-tales.yaml'), read(root, file));
  await assert.rejects(make(root), /collections\/020-two-tales\.yaml: collections\/010-two-tales\.yaml names the collection "two-tales" already/);
  // check collections says every problem at once, and a build stops on the first
  write('second-story, nowhere, nowhere');
  fs.writeFileSync(path.join(root, 'collections/bad.yaml'), 'stories: []\n');
  fs.writeFileSync(path.join(root, 'collections/notes.txt'), '');
  const problems = check({ root, story: 'collections', engine: plain, log: quiet });
  for (const m of [/020-two-tales\.yaml: collections\/010-two-tales\.yaml names the collection "two-tales" already/, /010-two-tales\.yaml: stories lists "nowhere" twice/, /010-two-tales\.yaml: unknown story "nowhere"/, /collections\/bad\.yaml:\n.*title/, /collections\/notes\.txt: is not read/])
    assert.ok(problems.some(p => m.test(p)), `check collections says ${m}`);
  assert.equal(problems.length, 5);
  for (const f of ['020-two-tales.yaml', 'bad.yaml', 'notes.txt']) fs.rmSync(path.join(root, 'collections', f));
  write('second-story, first-story');
  assert.deepEqual(check({ root, story: 'collections', engine: plain, log: quiet }), []);
  await make(root);
  const home = read(root, 'dist/en/index.html'), list = read(root, 'dist/en/collections/index.html'), one = read(root, 'dist/en/collections/two-tales/index.html');
  assert.ok(home.includes('<nav class="tabs" id="tabs"><a href="en/" aria-current="page">Stories</a><a href="en/collections/">Collections</a></nav>'), 'the main page links its stories and its collections');
  assert.ok(list.includes('<base href="../../">') && list.includes('const ROUTE = {"lang":"en","view":"collections"};'));
  assert.ok(list.includes('<a href="en/collections/two-tales/" data-collection="two-tales">') && list.includes('<span class="span">2</span><h2>Two tales</h2>'), 'the list names each collection with its count of stories');
  assert.ok(list.includes('<link rel="canonical" href="https://book.example/en/collections/">'));
  assert.ok(list.includes('"search_collections":"Search collections"') && list.includes("S.ui[lang].no_collection_match"), 'the list is searched as the stories are');
  assert.ok(one.includes('<base href="../../../">') && one.includes('<title>Two tales · Example book</title>') && one.includes('<p class="intro" id="intro">Both of them.</p>'));
  assert.ok(one.indexOf('data-id="second-story"') > 0 && one.indexOf('data-id="second-story"') < one.indexOf('data-id="first-story"'), 'a collection lists its stories in its own order');
  assert.ok(one.includes('<a href="en/">Stories</a><a href="en/collections/" aria-current="true">Collections</a></nav>') && one.includes('<h2 class="heading" id="heading">Two tales</h2>'), 'a collection leads back to both lists under its own title');
  assert.ok(read(root, 'dist/collections/two-tales/index.html').includes('const ROUTE = {"view":"collection","id":"two-tales"};'), 'the address without a language serves the default one');
  assert.ok(read(root, 'dist/sitemap-main.xml').includes('<loc>https://book.example/en/collections/two-tales/</loc>'));
  assert.ok(read(root, 'dist/llms.txt').includes('## Collections\n\n- [Two tales](https://book.example/en/collections/two-tales/): Both of them.'));
  // a draft leaves its collection, and a collection with no story left leaves the site with its pages
  fs.appendFileSync(path.join(root, second), '\ndraft: true\n');
  await make(root);
  const left = read(root, 'dist/en/collections/two-tales/index.html');
  assert.ok(left.includes('data-id="first-story"') && !left.includes('data-id="second-story"'));
  const said = [];
  assert.deepEqual(check({ root, story: 'collections', engine: plain, log: l => said.push(l) }), []);
  assert.match(said.join('\n'), /010-two-tales\.yaml: second-story is a draft, left out of the collection/);
  write('second-story');
  await make(root);
  assert.ok(!fs.existsSync(path.join(root, 'dist/collections')) && !fs.existsSync(path.join(root, 'dist/en/collections')), 'the pages of a collection that went are gone');
});

test('a collection is translated in the site catalogue, and a story cannot be named collections', async () => {
  const root = copy();
  edit(root, 'site.yaml', 'languages: [en]', 'languages: [en, tr]');
  fs.mkdirSync(path.join(root, 'collections')); fs.mkdirSync(path.join(root, 'i18n'), { recursive: true });
  fs.writeFileSync(path.join(root, 'collections/tales.yaml'), 'title: Tales\nstories: [first-story]\n');
  fs.writeFileSync(path.join(root, 'i18n/tr.yaml'), 'collections.tales.title: Masallar\n');
  await make(root);
  const tr = read(root, 'dist/tr/collections/index.html');
  assert.ok(tr.includes('<h2>Masallar</h2>') && tr.includes('<a href="tr/">Hikâyeler</a><a href="tr/collections/" aria-current="page">Koleksiyonlar</a>'), 'the list is in the page\'s language');
  assert.ok(read(root, 'dist/tr/collections/tales/index.html').includes('<title>Masallar · '));
  edit(root, 'content/first-story/story.yaml', 'id: first-story', 'id: collections');
  await assert.rejects(make(root), /the story id "collections" names the folder dist\/collections\//);
});

test('follows in story.yaml chains two stories, and follows.js names each one\'s neighbours', async () => {
  const root = copy(), first = 'content/first-story/story.yaml', second = 'content/second-story/story.yaml';
  fs.cpSync(path.join(root, 'content/first-story'), path.join(root, 'content/second-story'), { recursive: true });
  edit(root, second, 'id: first-story', 'id: second-story');
  fs.appendFileSync(path.join(root, second), '\nfollows: nowhere\n');
  await assert.rejects(make(root), /second-story\/story\.yaml.*follows names "nowhere", the stories are first-story, second-story/s);
  edit(root, second, 'follows: nowhere', 'follows: second-story');
  await assert.rejects(make(root), /follows names the story itself/);
  edit(root, second, 'follows: second-story', 'follows: first-story');
  await make(root);
  const js = read(root, 'dist/follows.js'), chain = JSON.parse(js.slice('window.KITAP_FOLLOWS = '.length, js.lastIndexOf(';')));
  assert.equal(chain['first-story'].next.id, 'second-story');
  assert.equal(chain['first-story'].previous, null);
  assert.equal(chain['second-story'].previous.id, 'first-story');
  assert.ok(chain['second-story'].previous.title.en, 'a neighbour carries its title in each language');
  fs.appendFileSync(path.join(root, first), '\nfollows: second-story\n');
  await assert.rejects(make(root), /follows leads back to .* in a circle/);
});

test('draft: true in story.yaml leaves the story out of a build, and --story builds it', async () => {
  const root = copy(), second = 'content/second-story/story.yaml', lines = [];
  fs.cpSync(path.join(root, 'content/first-story'), path.join(root, 'content/second-story'), { recursive: true });
  edit(root, second, 'id: first-story', 'id: second-story');
  fs.appendFileSync(path.join(root, second), '\ndraft: true\n');
  await make(root, { log: l => lines.push(l) });
  assert.ok(lines.includes('left out the draft second-story'), lines.join('\n'));
  assert.ok(!fs.existsSync(path.join(root, 'dist/second-story')), 'a draft has no folder in the site');
  assert.ok(!read(root, 'dist/en/index.html').includes('"id":"second-story"'), 'the main page does not list a draft');
  await make(root, { story: 'second-story' });
  assert.ok(fs.existsSync(path.join(root, 'dist/second-story/index.html')), 'a draft builds when the command names it');
});

test('every language kitap ships has every interface string of the English', () => {
  const dir = fileURLToPath(new URL('../src/i18n/', import.meta.url));
  const en = Object.keys(yaml.load(fs.readFileSync(path.join(dir, 'en.yaml'), 'utf8')));
  for (const file of fs.readdirSync(dir)) {
    const ui = yaml.load(fs.readFileSync(path.join(dir, file), 'utf8'));
    assert.deepEqual(en.filter(key => !(key in ui)), [], `${file} lacks strings a strict build asks every language for`);
  }
});

test('every language kitap ships has the strings of levels and follows', () => {
  const dir = fileURLToPath(new URL('../src/i18n/', import.meta.url));
  for (const file of fs.readdirSync(dir)) {
    const ui = yaml.load(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const key of ['all_levels', 'follows', 'next_story']) assert.ok(ui[key], `${file} has ${key}`);
    for (const key of ['follows', 'next_story']) assert.ok(ui[key].includes('{story}'), `${file} ${key} names {story}`);
    assert.deepEqual(Object.keys(ui.levels ?? {}), ['beginner', 'intermediate', 'advanced'], `${file} names the three levels`);
  }
});

test('cover_dark in story.yaml gives the card a second cover for a dark screen', async () => {
  const root = copy(), story = 'content/first-story/story.yaml', meta = yaml.load(read(root, story));
  fs.appendFileSync(path.join(root, story), `\ncover_dark: ${meta.cover ?? 'nothing'}\n`);
  if (!meta.cover) return assert.rejects(make(root), /cover_dark is the cover on a dark screen, add cover/);
  await make(root);
  const html = read(root, 'dist/en/index.html');
  assert.ok(/<picture><source srcset="[^"]+" media="\(prefers-color-scheme: dark\)"><img src="[^"]+" alt=""><\/picture>/.test(html), 'the card holds both covers');
  assert.ok(bundleOf(root).coverDark, 'the story knows its dark cover');
});

test('a field the engine does not know fails naming the file and the field, and a flat engine field is lifted under its key', async () => {
  const root = copy();
  edit(root, 'content/first-story/pages/020-two/page.yaml', 'plain: { note: hello }', 'note: hello');
  await make(root);
  assert.equal(bundleOf(root).pages[1].plain.note, 'hello');
  edit(root, 'content/first-story/pages/020-two/page.yaml', 'note: hello', 'nothing: here');
  await assert.rejects(make(root), /020-two\/page\.yaml:\n  \(root\): Unrecognized key: "nothing"/);
});

test('a link to something the page does not hold fails with the engine\'s words', async () => {
  const root = copy();
  edit(root, 'content/first-story/pages/010-one/text/en.md', '(@apple)', '(@pear)');
  await assert.rejects(make(root), /010-one\/text\/en\.md: \[apple\]\(@pear\) links to "pear", which the page's things do not hold/);
});

test('site.yaml names the engine, which resolves from plugins/engines/ or fails naming both places', async () => {
  const root = copy();
  await assert.rejects(build({ root, log: quiet, localAssets: true }), /engine "plain" is not installed: npm install @openbooknetwork\/plain, or add plugins\/engines\/plain\.mjs/);
  fs.mkdirSync(path.join(root, 'plugins/engines'), { recursive: true });
  fs.cpSync(fileURLToPath(new URL('./engines/', import.meta.url)), path.join(root, 'plugins/engines/'), { recursive: true });
  fs.writeFileSync(path.join(root, 'plugins/engines/plain.mjs'), read(root, 'plugins/engines/plain.mjs').replace("'../../src/index.mjs'", JSON.stringify(fileURLToPath(new URL('../src/index.mjs', import.meta.url)))));
  const r = await build({ root, log: quiet, localAssets: true });
  assert.equal(r.stories.length, 1);
  assert.equal(loadEngine(root, 'plain').id, 'plain');
});

test('i18n writes the story catalogue with the engine\'s labels and the site catalogue', async () => {
  const root = copy();
  edit(root, 'content/first-story/story.yaml', 'languages: [en]', 'languages: [en, tr]');
  fs.copyFileSync(path.join(root, 'content/first-story/pages/010-one/text/en.md'), path.join(root, 'content/first-story/pages/010-one/text/tr.md'));
  fs.copyFileSync(path.join(root, 'content/first-story/pages/020-two/text/en.md'), path.join(root, 'content/first-story/pages/020-two/text/tr.md'));
  const written = i18n({ root, lang: 'tr', log: quiet, engine: plain });
  assert.ok(written.some(f => f.endsWith('content/first-story/i18n/tr.yaml')));
  const cat = read(root, 'content/first-story/i18n/tr.yaml');
  assert.ok(cat.includes('pages.one.title: ""') && cat.includes('story.title: ""'));
});

test('i18n --check compares a story\'s translation with its source, page by page and key by key', async () => {
  const root = copy();
  edit(root, 'content/first-story/story.yaml', 'languages: [en]', 'languages: [en, tr]');
  const one = 'content/first-story/pages/010-one/text/', two = 'content/first-story/pages/020-two/text/', cat = 'content/first-story/i18n/tr.yaml';
  const o = { root, lang: 'tr', story: 'first-story', engine: plain };
  fs.writeFileSync(path.join(root, two, 'en.md'), '## In 1453\n\nThe city fell in 1453, with 80,000 men.\n');
  fs.copyFileSync(path.join(root, one, 'en.md'), path.join(root, one, 'tr.md'));
  i18n({ ...o, log: quiet });
  const keys = Object.keys(yaml.load(read(root, cat)));
  assert.deepEqual(checkTranslation(o), ['pages/020-two: no text/tr.md', `${cat}: ${keys.length} empty, ${keys.slice(0, 5).join(', ')}${keys.length > 5 ? ', ...' : ''}`]);
  fs.writeFileSync(path.join(root, cat), yaml.dump(Object.fromEntries(keys.map(k => [k, `tr ${k}`]))));
  fs.writeFileSync(path.join(root, two, 'tr.md'), 'Şehir düştü.\n\n80.000 asker.\n\nÜçüncü paragraf.\n');
  assert.deepEqual(checkTranslation(o), [
    'pages/020-two: 3 paragraphs, the en text has 2',
    'pages/020-two: 0 headings, the en text has 1',
    'pages/020-two: 1453 of the en text does not appear',
  ]);
  // the year counts in any script's digits
  fs.writeFileSync(path.join(root, two, 'tr.md'), '## ١٤٥٣\n\nŞehir düştü.\n');
  assert.deepEqual(checkTranslation(o), []);
  await assert.rejects(async () => checkTranslation({ ...o, lang: 'de' }), /add de to languages in story.yaml/);
  await assert.rejects(async () => checkTranslation({ ...o, lang: 'en' }), /default language/);
});

test('i18n --stale lists what changed since --stamp, by block and by key', async () => {
  const root = copy();
  edit(root, 'content/first-story/story.yaml', 'languages: [en]', 'languages: [en, tr]');
  const page = 'content/first-story/pages/020-two/text/', cat = 'content/first-story/i18n/tr.yaml', staleFile = '.cache/kitap/stale/first-story/tr.yaml';
  const en = ['A second page.', 'It has four blocks.', 'The third one.', 'And the last.'];
  fs.writeFileSync(path.join(root, page, 'en.md'), en.join('\n\n') + '\n');
  fs.writeFileSync(path.join(root, page, 'tr.md'), en.map(b => 'tr ' + b).join('\n\n') + '\n');
  fs.copyFileSync(path.join(root, 'content/first-story/pages/010-one/text/en.md'), path.join(root, 'content/first-story/pages/010-one/text/tr.md'));
  const lines = [], o = { root, lang: 'tr', story: 'first-story', log: l => lines.push(l), engine: plain };
  i18n(o);
  const filled = Object.fromEntries(Object.entries(yaml.load(read(root, cat))).map(([k, v]) => [k, v || `tr ${k}`]));
  fs.writeFileSync(path.join(root, cat), yaml.dump(filled));
  i18n({ ...o, stale: true });
  let list = yaml.load(read(root, staleFile));
  assert.deepEqual(Object.values(list.pages).map(p => p.state), ['unstamped', 'unstamped']);
  assert.ok(list.strings.length > 0 && list.strings.every(s => s.state === 'unstamped'));
  assert.equal(lines.at(-1), `first-story tr: 2 pages and ${list.strings.length} strings unstamped`);
  i18n({ ...o, stamp: true });
  const stamps = yaml.load(read(root, 'content/first-story/i18n/stamps/tr.yaml'));
  assert.equal(stamps.pages.two.length, 4);
  assert.equal(Object.keys(stamps.strings).length, list.strings.length);
  i18n({ ...o, stale: true });
  assert.equal(lines.at(-1), 'first-story tr: up to date');
  assert.ok(!fs.existsSync(path.join(root, staleFile)));
  // the English changes one block, drops one and gains one, and a string loses its translation
  fs.writeFileSync(path.join(root, page, 'en.md'), ['A second page.', 'It has four blocks now.', 'And the last.', 'A new one.'].join('\n\n') + '\n');
  i18n({ ...o, stale: true });
  assert.deepEqual(yaml.load(read(root, staleFile)).strings, []);
  assert.equal(lines.at(-1), 'first-story tr: 3 blocks');
  edit(root, cat, 'tr pages.two.title', '');
  i18n({ ...o, stale: true });
  list = yaml.load(read(root, staleFile));
  assert.deepEqual(Object.keys(list.pages), ['two']);
  assert.deepEqual(list.pages.two.blocks, [
    { at: 2, state: 'changed', en: 'It has four blocks now.', tr: 'tr It has four blocks.' },
    { state: 'removed', tr: 'tr The third one.' },
    { at: 4, state: 'new', en: 'A new one.' },
  ]);
  assert.deepEqual(list.strings, [{ key: 'pages.two.title', file: 'content/first-story/i18n/tr.yaml', state: 'new', en: 'Two' }]);
  assert.equal(lines.at(-1), 'first-story tr: 3 blocks, 1 string');
  // the translation follows, with as many blocks as the English, and the list reads its blocks at the new positions
  fs.writeFileSync(path.join(root, page, 'tr.md'), ['tr A second page.', 'tr It has four blocks now.', 'tr And the last.', 'tr A new one.'].join('\n\n') + '\n');
  i18n({ ...o, stale: true });
  assert.equal(yaml.load(read(root, staleFile)).pages.two.blocks[0].tr, 'tr It has four blocks now.');
  edit(root, cat, 'pages.two.title: ""', 'pages.two.title: "tr Two"');
  i18n({ ...o, stamp: true });
  i18n({ ...o, stale: true });
  assert.equal(lines.at(-1), 'first-story tr: up to date');
  await assert.rejects(async () => i18n({ ...o, stale: true, stamp: true }), /--stale or --stamp, one of them/);
  // without a language, one build covers every language of the story
  edit(root, page + 'en.md', 'A new one.', 'A newer one.');
  i18n({ ...o, lang: undefined, stale: true });
  assert.equal(lines.at(-1), 'first-story tr: 1 block');
  fs.writeFileSync(path.join(root, page, 'tr.md'), ['tr A second page.', 'tr It has four blocks now.', 'tr And the last.', 'tr A newer one.'].join('\n\n') + '\n');
  i18n({ ...o, lang: undefined, stamp: true });
  i18n({ ...o, lang: undefined, stale: true });
  assert.equal(lines.at(-1), 'first-story tr: up to date');
  await assert.rejects(async () => i18n({ ...o, lang: undefined }), /usage: kitap i18n/);
});

test('kitap check runs the checks of plugins/checks after its own, with the pages the command names marked', () => {
  const root = copy(), dir = path.join(root, 'plugins', 'checks');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'words.mjs'), "import fs from 'fs';\nimport path from 'path';\nexport default ({ pages, rel }) => pages.filter(p => p.checked && fs.existsSync(path.join(p.dir, 'page.yaml'))).map(p => `${rel(p.dir)} is read`);\n");
  const all = check({ root, story: 'first-story', engine: plain });
  assert.equal(all.length, 2);
  assert.match(all[0], /^words: content\/first-story\/pages\/.* is read$/);
  assert.equal(check({ root, story: 'first-story', pages: ['one'], engine: plain }).length, 1);
  fs.writeFileSync(path.join(dir, 'advice.mjs'), "export default ({ note }) => { note('weigh this'); return []; };\n");
  const lines = [];
  assert.equal(check({ root, story: 'first-story', engine: plain, log: l => lines.push(l) }).length, 2, 'a note is no problem');
  assert.ok(lines.includes('advice: note: weigh this'));
  fs.rmSync(path.join(dir, 'advice.mjs'));
  fs.writeFileSync(path.join(dir, 'broken.mjs'), 'export const x = 1;\n');
  assert.match(check({ root, story: 'first-story', engine: plain })[0], /plugins\/checks\/broken\.mjs:? ?.*a check exports a function as its default/s);
});

test('a page takes a when before our era, and the order check counts its years backwards', async () => {
  const root = copy(), page = n => `content/first-story/pages/${n}/page.yaml`;
  const add = (n, when) => fs.writeFileSync(path.join(root, page(n)), read(root, page(n)).replace(/^when:.*\n/m, '') + `when: ${when}\n`);
  add('010-one', '-0335-03'); add('020-two', '-0334');
  await make(root);
  assert.equal((await make(root)).stories[0].span.en, '335 BC – 334 BC', 'the span reads the years as BC');
  add('020-two', '-0335-01');
  await assert.rejects(make(root), /020-two starts -0335-01-01, before .*010-one which starts -0335-03-01/s, 'January comes before March inside a year BC');
  add('020-two', '-0336');
  await assert.rejects(make(root), /020-two starts -0336-01-01, before/, '336 BC comes before 335 BC');
  add('020-two', '{ from: -0335-06, to: -0336 }');
  await assert.rejects(make(root), /when\.to is before when\.from/);
  add('010-one', '-335'); add('020-two', '1919');
  await make(root);
});

test('a strict build with noStore runs every check and leaves the store unasked', async () => {
  const root = copy(), lines = [], real = globalThis.fetch;
  fs.appendFileSync(path.join(root, 'site.yaml'), 'assets: { url: https://assets.example.org/, bucket: assets, endpoint: https://store.example.org }\n');
  globalThis.fetch = async () => { throw new Error('the store was asked'); };
  try { await build({ root, log: l => lines.push(l), engine: plain, strict: true, noStore: true }); } finally { globalThis.fetch = real; }
  assert.ok(lines.some(l => /the store was not asked, --no-store/.test(l)));
});

test('an image id no folder holds is a placeholder: the page shows a labelled box, a check and a build say it waits, and a strict build stops', async () => {
  const root = copy(), text = 'content/first-story/pages/010-one/text/en.md';
  fs.appendFileSync(path.join(root, text), '\n@image harbour-view\n');
  const lines = [];
  await build({ root, log: l => lines.push(l), engine: plain, localAssets: true });
  const image = bundleOf(root).images['harbour-view'];
  assert.ok(image.placeholder && image.src.startsWith('data:image/svg+xml,'), 'the bundle holds a picture for it');
  assert.ok(decodeURIComponent(image.src).includes('IMAGE PLACEHOLDER') && decodeURIComponent(image.src).includes('harbour-view'), 'the picture names it');
  assert.equal(image.caption.en, 'Image placeholder: harbour-view');
  assert.ok(lines.some(l => /warning: image "harbour-view" waits for its image, .*010-one.* shows a placeholder/.test(l)), 'the build says it waits');
  assert.ok(read(root, 'dist/first-story/en.md').includes('](data:image/svg+xml,'), 'the Markdown of the story links the picture itself');
  const said = [];
  assert.deepEqual(check({ root, story: 'first-story', engine: plain, log: l => said.push(l) }), [], 'the check passes');
  assert.ok(said.some(l => /^waiting: image "harbour-view" in /.test(l)), 'and says it waits');
  await assert.rejects(build({ root, log: quiet, engine: plain, localAssets: true, strict: true, noStore: true }), /unknown image "harbour-view"/);
  // a cover is the story's face on the main page and in link previews, and never waits
  const root2 = copy();
  edit(root2, 'content/first-story/story.yaml', /^cover:.*$/m, '');
  fs.appendFileSync(path.join(root2, 'content/first-story/story.yaml'), '\ncover: harbour-view\n');
  await assert.rejects(make(root2), /story\.yaml cover: unknown image "harbour-view"/);
});

test('a page with no text yet waits: it shows a placeholder line, a check and a build say so, and a strict build stops', async () => {
  const root = copy(), page = 'content/first-story/pages/010-one';
  fs.rmSync(path.join(root, page, 'text'), { recursive: true });
  const lines = [];
  await build({ root, log: l => lines.push(l), engine: plain, localAssets: true });
  assert.ok(Object.values(bundleOf(root).pages[0].html).some(h => h.includes('TEXT PLACEHOLDER')), 'the page shows the placeholder line');
  assert.ok(lines.some(l => /warning: .*010-one waits for its text/.test(l)), 'the build says it waits');
  const said = [];
  assert.deepEqual(check({ root, story: 'first-story', engine: plain, log: l => said.push(l) }), [], 'the check passes');
  assert.ok(said.some(l => /^waiting: text of .*010-one/.test(l)), 'and says it waits');
  await assert.rejects(build({ root, log: quiet, engine: plain, localAssets: true, strict: true, noStore: true }), /010-one: text\/en\.md is missing/);
});

test('shared/images.yaml gives a name of the story its image folder, or none', async () => {
  const root = copy(), story = 'content/first-story', text = `${story}/pages/010-one/text/en.md`;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';
  const folder = path.join(root, story, 'shared/images/harbour-view-3f9a1c');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'image.svg'), svg);
  const sha256 = crypto.createHash('sha256').update(svg).digest('hex');
  fs.writeFileSync(path.join(folder, 'image.yaml'), `caption: The harbour\nfile: image.svg\nsha256: ${sha256}\n`);
  const names = 'harbour-view: harbour-view-3f9a1c\nquay-at-dawn: none\n';
  fs.writeFileSync(path.join(root, story, 'shared/images.yaml'), names);
  fs.appendFileSync(path.join(root, text), '\n@image harbour-view\n\n@image quay-at-dawn\n');
  const lines = [];
  await build({ root, log: l => lines.push(l), engine: plain, localAssets: true, strict: true, noStore: true });
  const bundle = bundleOf(root);
  const shown = bundle.images['harbour-view-3f9a1c'];
  assert.ok(shown && !shown.placeholder, 'the name shows its folder');
  assert.ok(!bundle.images['harbour-view'] && !bundle.images['quay-at-dawn'], 'no placeholder stands for either name');
  assert.ok(!lines.some(l => /waits for its image/.test(l)), 'nothing waits, and a strict build passes');
  assert.equal(read(root, text).includes('@image harbour-view'), true, 'the page keeps the name');
  const md = read(root, 'dist/first-story/en.md');
  assert.ok(md.includes('The harbour'), 'the export shows the image');
  assert.ok(!md.includes('quay-at-dawn'), 'and none for the name given none');
  // a name the file gives a folder no story holds stops the build, wherever it stands
  edit(root, `${story}/shared/images.yaml`, 'harbour-view-3f9a1c', 'harbour-view-000000');
  await assert.rejects(make(root), /unknown image "harbour-view-000000"/);
  // a folder's own id is never looked up: a page that names a folder reads as before
  const root2 = copy();
  fs.cpSync(folder, path.join(root2, story, 'shared/images/harbour-view-3f9a1c'), { recursive: true });
  fs.writeFileSync(path.join(root2, story, 'shared/images.yaml'), 'harbour-view-3f9a1c: none\n');
  fs.appendFileSync(path.join(root2, text), '\n@image harbour-view-3f9a1c\n');
  await make(root2);
  assert.ok(bundleOf(root2).images['harbour-view-3f9a1c'], 'the folder id wins over the file');
});

test('shared/images.yaml: a bad value, a name it does not give, a loop of names and a cover of none', async () => {
  const story = 'content/first-story', text = `${story}/pages/010-one/text/en.md`;
  const names = (root, body) => fs.writeFileSync(path.join(root, story, 'shared/images.yaml'), body);
  const shared = root => fs.mkdirSync(path.join(root, story, 'shared'), { recursive: true });
  // a value is an image folder id or none
  let root = copy(); shared(root); names(root, 'harbour-view: harbour\n');
  await assert.rejects(make(root), /an image folder id, such as hastings-knights-3f9a1c, or none/);
  // a name the file does not give waits, as any placeholder does
  root = copy(); shared(root); names(root, 'quay-at-dawn: none\n');
  fs.appendFileSync(path.join(root, text), '\n@image harbour-view\n');
  await make(root);
  assert.ok(bundleOf(root).images['harbour-view'].placeholder, 'it shows a placeholder');
  // a name that gives a folder id no folder holds stops, and two names that give each other cannot loop
  root = copy(); shared(root); names(root, 'aa-aaaaaa: bb-bbbbbb\nbb-bbbbbb: aa-aaaaaa\n');
  fs.appendFileSync(path.join(root, text), '\n@image aa-aaaaaa\n');
  await assert.rejects(make(root), /unknown image "bb-bbbbbb", make its folder with kitap image/);
  // a cover shows an image: none is no cover
  root = copy(); shared(root); names(root, 'harbour-view: none\n');
  edit(root, `${story}/story.yaml`, /^cover:.*$/m, '');
  fs.appendFileSync(path.join(root, story, 'story.yaml'), '\ncover: harbour-view\n');
  await assert.rejects(make(root), /cover: "harbour-view" is given none in shared\/images\.yaml, and a cover shows an image/);
});

test('the main page lists each story as a link to it, and an engine with a view of its own shows the story in hand there', async () => {
  const root = copy();
  make(root);
  let html = read(root, 'dist/en/index.html');
  assert.ok(html.includes('<a href="first-story/en/" data-id="first-story">'), 'a row is the link to its story, so one click opens it');
  assert.ok(html.includes('"home":null') && html.includes('id="place" hidden'), 'an engine without a view leaves its box out');
  assert.ok(!fs.existsSync(path.join(root, 'dist/plain-home.js')));
  // the view: a script the main page adds once it has loaded, and what it shows for each story, from the story.yaml
  fs.writeFileSync(path.join(root, 'home.js'), 'window.KITAP_HOME.view({ show() {} });\n');
  make(root, { engine: { ...plain, home: { script: path.join(root, 'home.js'), libraries: [], place: story => ({ of: story.id }), config: () => ({ data: 'vendor/x.json' }) } } });
  html = read(root, 'dist/en/index.html');
  assert.match(html, /"home":\{"scripts":\["plain-home\.js\?v=[0-9a-f]+"\],"config":\{"data":"vendor\/x\.json"\}\}/);
  assert.ok(html.includes('"place":{"of":"first-story"}'), 'each story carries what the view shows for it');
  assert.ok(html.includes('<div class="place" id="place"></div>'), 'the view has its box');
  assert.equal(read(root, 'dist/plain-home.js'), 'window.KITAP_HOME.view({ show() {} });\n');
});
