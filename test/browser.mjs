// The story page in a real browser: node test/browser.mjs. It builds example/ with seven pages in two languages,
// serves it, and drives headless Chrome through it, counting the requests each step makes. It needs Google Chrome,
// so it is not one of the tests npm test runs. CHROME names the browser's binary where it is not in its usual place.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { fileURLToPath, pathToFileURL } from 'url';
import { build } from '../src/index.mjs';
import { resolve, typeOf } from '../src/routes.mjs';
import plain from './engines/plain.mjs';

const EXAMPLE = fileURLToPath(new URL('../example/', import.meta.url));
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = (root, f) => fs.readFileSync(path.join(root, f), 'utf8');

async function site(engine, glossary = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kitap-browser-'));
  fs.cpSync(EXAMPLE, root, { recursive: true });
  for (const n of ['030-three', '040-four', '050-five', '060-six', '070-seven']) fs.cpSync(path.join(root, 'content/first-story/pages/020-two'), path.join(root, 'content/first-story/pages', n), { recursive: true });
  for (const f of ['content/first-story/story.yaml', 'site.yaml']) fs.writeFileSync(path.join(root, f), read(root, f).replace('languages: [en]', 'languages: [en, tr]'));
  // two glossary entries: the first page binds one under two words, the second page the other
  if (glossary) {
    const write = (f, text) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
    write('content/first-story/pages/010-one/text/en.md', 'The [apple](@apple) is red. A [pippin](#apple-kind) is one, and [pippins](#apple-kind) keep well.\n');
    write('content/first-story/pages/020-two/text/en.md', 'A second page, with a [cart](#cart).\n');
    write('content/shared/glossary/apple-kind/entry.yaml', 'title: Pippin\nsources: ["A book of apples."]\n');
    write('content/shared/glossary/apple-kind/text/en.md', 'An apple grown from a pip.\n');
    write('content/shared/glossary/cart/entry.yaml', 'title: Cart\n');
    write('content/shared/glossary/cart/text/en.md', 'Two wheels and a horse.\n');
  }
  await build({ root, log: () => {}, engine, localAssets: true });
  return path.join(root, 'dist');
}
// dist/ as the Worker serves it. rules.gone answers 404 for the paths it matches, rules.slow holds them back.
function serve(dist, rules) {
  const server = http.createServer(async (req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const exists = key => fs.existsSync(path.join(dist, key)) && fs.statSync(path.join(dist, key)).isFile();
    const r = await resolve(url, exists);
    if (r.location) { res.writeHead(301, { location: r.location }); return res.end(); }
    if (rules.gone?.test(url)) { res.writeHead(404); return res.end('not found'); }
    if (rules.slow?.test(url)) await sleep(rules.wait ?? 600);
    res.writeHead(r.status, { 'content-type': typeOf(r.key), 'cache-control': 'no-store' });
    res.end(fs.readFileSync(path.join(dist, r.key)));
  });
  return new Promise(done => server.listen(0, () => done(server)));
}
async function browser() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kitap-chrome-')), port = 9400 + Math.floor(Math.random() * 400);
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1400,900', '--lang=en-US', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 60 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch {} }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
  let id = 0; const pending = new Map(), requests = [], events = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); }
    if (d.method === 'Network.requestWillBeSent') requests.push(new URL(d.params.request.url).pathname);
    if (d.method === 'Page.frameNavigated' && !d.params.frame.parentId) events.push('navigated');
    if (d.method === 'Page.loadEventFired') events.push('load');
    if (d.method === 'Runtime.exceptionThrown') events.push(`error: ${d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text}`);
  };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  for (const d of ['Network', 'Page', 'Runtime']) await send(`${d}.enable`);
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  // counts the paragraphs of the text that leave the page, and notes when the load event fired against each part's request
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__gone = 0; new MutationObserver(l => { for (const m of l) for (const n of m.removedNodes) if (n.nodeType === 1 && m.target.id === 'story' && n.matches('p:not(.steps):not(.chain)')) window.__gone++; }).observe(document, { subtree: true, childList: true });` });
  const until = async (expr, what, ms = 5000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await ev(expr)) return; await sleep(40); } throw new Error(`waited ${ms} ms for ${what}; errors: ${events.filter(e => e.startsWith('error')).join(' | ') || 'none'}`); };
  return { send, ev, until, requests, events, close: () => { ws.close(); chrome.kill(); },
    open: async url => { requests.length = 0; events.length = 0; await send('Page.navigate', { url }); },
    click: sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`) };
}
const parts = list => list.filter(p => /\/[0-9a-f]{10}\//.test(p)).map(p => p.replace(/^.*\/[0-9a-f]{10}\//, ''));
const MAP = `document.getElementById('map').textContent`;
let passed = 0;
const step = async (name, f) => { await f(); passed++; console.log(`ok  ${name}`); };

const rules = {};
const dist = await site(plain), server = await serve(dist, rules), at = `http://localhost:${server.address().port}/first-story`;
const b = await browser();
try {
  await step('landing on the fifth page asks for the core, one language, its chunk, then the chunk after', async () => {
    await b.open(`${at}/en/five/`);
    await b.until(`${MAP} === 'five'`, 'the engine to show the page');
    await b.until(`performance.getEntriesByName('ready').length === 1`, 'the ready mark');
    await sleep(300);
    // the page's own four download together, each once, and the chunk after follows
    assert.deepEqual(parts(b.requests).slice(0, 4).sort(), ['chunk/001.en.js', 'chunk/001.js', 'core.js', 'lang/en.js']);
    assert.deepEqual(parts(b.requests).slice(4), ['chunk/002.js', 'chunk/002.en.js']);
    assert.equal(await b.ev('window.__gone'), 0, 'the text the page came with is not written again');
    assert.equal(await b.ev(`document.querySelectorAll('#story .steps').length`), 0);
    assert.equal(await b.ev(`document.getElementById('stepno').textContent`), '5 / 7');
    assert.equal(await b.ev(`document.getElementById('next').textContent.trim()`), 'Next');
    assert.deepEqual(b.events.filter(e => e.startsWith('error')), []);
  });
  await step('a turn to the sixth and the seventh page asks for nothing', async () => {
    b.requests.length = 0;
    await b.click('#next');
    assert.equal(await b.ev(MAP), 'six', 'the page is drawn in the same step');
    assert.equal(await b.ev('location.pathname'), '/first-story/en/six/');
    await b.click('#next');
    assert.equal(await b.ev(MAP), 'seven');
    assert.ok(await b.ev(`document.getElementById('next').disabled`));
    await sleep(200);
    assert.deepEqual(parts(b.requests), []);
  });
  await step('a step back from the seventh page asks for nothing, and one more asks for the chunk before', async () => {
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    assert.equal(await b.ev(MAP), 'six');
    await sleep(150);
    assert.deepEqual(parts(b.requests), []);
    await b.click('#prev');
    assert.equal(await b.ev(MAP), 'five');
    await b.until(`document.querySelector('script[src$="chunk/000.en.js"]')`, 'the chunk before');
    assert.deepEqual(parts(b.requests), ['chunk/000.js', 'chunk/000.en.js']);
  });
  await step('a jump to a page whose chunk is not there changes the address at once and draws when the chunk lands', async () => {
    await b.open(`${at}/en/one/`);
    await b.until(`${MAP} === 'one'`, 'the first page');
    rules.slow = /chunk\/002/;
    await b.click('#nav a[data-page="6"]');
    assert.equal(await b.ev('location.pathname'), '/first-story/en/seven/');
    assert.equal(await b.ev(MAP), 'one', 'the shown page stays until the chunk lands');
    assert.ok(await b.ev(`document.body.classList.contains('waiting')`));
    assert.equal(await b.ev(`document.querySelector('#nav [aria-current]').dataset.page`), '6', 'the contents list marks the page asked for');
    await b.until(`${MAP} === 'seven'`, 'the last page');
    assert.ok(!await b.ev(`document.body.classList.contains('waiting')`));
    assert.match(await b.ev(`document.getElementById('story').textContent`), /\S/);
    rules.slow = null;
  });
  await step('the back button returns to the page before, and a change of language asks for that language\'s two files', async () => {
    await b.ev('history.back()');
    await b.until(`${MAP} === 'one' && location.pathname === '/first-story/en/one/'`, 'the page before');
    b.requests.length = 0;
    await b.ev(`(() => { const s = document.getElementById('lang'); s.value = 'tr'; s.dispatchEvent(new Event('change')); })()`);
    await b.until(`document.documentElement.lang === 'tr'`, 'the page in Turkish');
    assert.equal(await b.ev('location.pathname'), '/first-story/tr/one/');
    assert.deepEqual(parts(b.requests).slice(0, 2).sort(), ['chunk/000.tr.js', 'lang/tr.js']);
    assert.notEqual(await b.ev(`document.getElementById('next').textContent.trim()`), 'Next');
  });
  await step('the bare story address opens the first page in the reader\'s language, with no page before it to start from', async () => {
    await b.ev('try { localStorage.clear(); } catch {}');
    await b.open(`${at}/`);
    // the page before this one showed the first page too, so the address is what tells the new page has started
    await b.until(`location.pathname === '/first-story/en/one/' && ${MAP} === 'one'`, 'the first page at its address');
    await b.until(`document.querySelector('script[src$="chunk/000.en.js"]')`, 'the first chunk');
    assert.deepEqual(parts(b.requests).sort(), ['chunk/000.en.js', 'chunk/000.js', 'core.js', 'lang/en.js'], 'nothing is preloaded: the language is picked in the page');
    assert.equal(await b.ev('location.pathname'), '/first-story/en/one/');
    assert.equal(await b.ev(`document.querySelector('#story a.start')`), null, 'no Start to press');
    assert.equal(await b.ev(`document.getElementById('prev').disabled`), true, 'nothing stands before the first page');
  });
  await step('at the bare address a reader of another language gets the first page in theirs', async () => {
    await b.open(`${at}/tr/five/`);
    await b.until(`location.pathname === '/first-story/tr/five/' && ${MAP} === 'five'`, 'a page in Turkish');
    await b.ev(`(() => { const l = document.getElementById('lang'); l.value = 'tr'; l.dispatchEvent(new Event('change')); })()`);
    await b.open(`${at}/`);
    await b.until(`location.pathname === '/first-story/tr/one/' && ${MAP} === 'one'`, 'the first page in Turkish');
    await b.until(`document.querySelector('script[src$="chunk/000.tr.js"]')`, 'the Turkish chunk');
    // the page came with the text of the story's default language, which is drawn again in the reader's
    await b.until('window.__gone > 0', 'the text drawn again in Turkish');
    assert.deepEqual(b.events.filter(e => e.startsWith('error')), []);
    await b.ev('try { localStorage.clear(); } catch {}');
  });
  await step('a language\'s own address holds the first page', async () => {
    await b.open(`${at}/tr/`);
    await b.until(`location.pathname === '/first-story/tr/one/' && ${MAP} === 'one'`, 'the first page at its address');
    assert.equal(await b.ev(`document.querySelector('#story a.start')`), null, 'no Start to press');
  });
  await step('a part that is gone reloads the page once and no more, and the page still reads', async () => {
    await b.open(`${at}/en/one/`);
    await b.until(`${MAP} === 'one'`, 'the first page');
    rules.gone = /chunk\/002/; b.events.length = 0;
    await b.click('#nav a[data-page="6"]');
    await b.until(`document.readyState === 'complete' && location.pathname === '/first-story/en/seven/' && !!document.getElementById('nav').querySelector('a[data-page]')`, 'the reload at the address asked for');
    await sleep(600);
    assert.equal(b.events.filter(e => e === 'navigated').length, 1, 'one reload');
    assert.match(await b.ev(`document.getElementById('story').textContent`), /\S/, 'the text of the page is there');
    assert.equal(await b.ev(`document.getElementById('stepno').textContent`), '7 / 7');
    rules.gone = null;
  });
  await step('a story opens from file://', async () => {
    await b.open(pathToFileURL(path.join(dist, 'first-story/en/five/index.html')).href);
    await b.until(`${MAP} === 'five'`, 'the page from a file');
    await b.click('#next');
    assert.equal(await b.ev(MAP), 'six');
    assert.deepEqual(b.events.filter(e => e.startsWith('error')), []);
  });
  // an engine that starts late: its script and its part of the bundle come after the load event
  const late = { ...plain, client: { ...plain.client, late: true }, bundle: content => ({ ...plain.bundle(content), deferred: ['count'] }) };
  const dist2 = await site(late), server2 = await serve(dist2, rules), at2 = `http://localhost:${server2.address().port}/first-story`;
  await step('a late engine\'s script and base are asked for after the load event, and the page is ready before them', async () => {
    rules.slow = /plain\.js|base\.js/; rules.wait = 500;
    await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('load', () => { window.__atLoad = performance.getEntriesByType('resource').map(r => r.name); });` });
    await b.open(`${at2}/en/two/`);
    await b.until(`performance.getEntriesByName('ready').length === 1`, 'the ready mark');
    assert.equal(await b.ev(MAP), '', 'the viewport is empty until the engine comes');
    assert.equal(await b.ev(`document.getElementById('next').textContent.trim()`), 'Next', 'the buttons work before the engine');
    await b.until(`${MAP} === 'two'`, 'the engine');
    const atLoad = await b.ev('window.__atLoad');
    assert.ok(!atLoad.some(u => /plain\.js|base\.js|follows\.js|chunk\/001/.test(u)), `nothing late is asked for before the load event: ${atLoad.join(' ')}`);
    assert.ok(parts(b.requests).includes('base.js') && b.requests.some(p => p.endsWith('/plain.js')));
    assert.equal(await b.ev(`BUNDLE.plain.count`), 7, 'the base merged into the bundle');
    assert.deepEqual(b.events.filter(e => e.startsWith('error')), []);
    rules.slow = null;
  });
  server2.close();

  // ---------- the glossary ----------
  const dist3 = await site(plain, true), server3 = await serve(dist3, rules), at3 = `http://localhost:${server3.address().port}/first-story`;
  const shown = sel => `(e => !!e && !e.hidden && getComputedStyle(e).display !== 'none')(document.querySelector(${JSON.stringify(sel)}))`;
  const H2 = sel => `document.querySelector(${JSON.stringify(sel + ' h2')})?.textContent`;
  await b.ev('try { localStorage.clear(); } catch {}');
  await step('a click on a bound word opens its entry beside the page, and a click on a word of the open entry leaves it open', async () => {
    await b.open(`${at3}/en/one/`);
    await b.until(`${MAP} === 'one'`, 'the first page');
    await b.until(`performance.getEntriesByName('ready').length === 1`, 'the ready mark');
    assert.ok(!parts(b.requests).slice(0, 4).some(p => p.startsWith('glossary')), 'the page does not wait for the glossary');
    await b.until(`document.querySelector('script[src$="glossary.en.js"]')`, 'the glossary fetched after the load');
    assert.equal(await b.ev(shown('#entry')), false);
    await b.click('#story a.term');
    await b.until(shown('#entry'), 'the entry');
    assert.equal(await b.ev(H2('#entry')), 'Pippin');
    assert.match(await b.ev(`document.getElementById('entry-text').textContent`), /An apple grown from a pip\..*A book of apples\./s);
    assert.equal(await b.ev(`document.querySelectorAll('#story a.term[aria-expanded="true"]').length`), 2, 'both words of the entry are marked');
    assert.equal(await b.ev('location.pathname + location.hash'), '/first-story/en/one/', 'the address stays the page\'s');
    assert.equal(await b.ev(MAP), 'one', 'the picture stays');
    assert.equal(await b.ev(`document.activeElement.tagName`), 'H2', 'focus moves to the entry');
    await b.ev(`document.querySelectorAll('#story a.term')[1].click()`);
    await b.click('#story a.term');
    assert.equal(await b.ev(shown('#entry')), true, 'a click on a word of the open entry leaves it open');
    await b.click('#entry-close');
  });
  await step('Close, Escape and a turn of the page close the entry, and focus returns to the word', async () => {
    await b.click('#story a.term'); await b.until(shown('#entry'), 'the entry');
    await b.click('#entry-close');
    assert.equal(await b.ev(shown('#entry')), false);
    assert.equal(await b.ev(`document.activeElement.dataset.term`), 'apple-kind');
    await b.click('#story a.term'); await b.until(shown('#entry'), 'the entry again');
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.equal(await b.ev(shown('#entry')), false);
    await b.click('#story a.term'); await b.until(shown('#entry'), 'the entry a third time');
    await b.click('#next');
    assert.equal(await b.ev(MAP), 'two');
    assert.equal(await b.ev(shown('#entry')), false, 'a new page has no entry open');
    await b.click('#story a.term'); await b.until(shown('#entry'), 'the second page\'s entry');
    assert.equal(await b.ev(H2('#entry')), 'Cart');
  });
  await step('Next on the last page leads to the glossary, which shows the terms and one entry, and no picture', async () => {
    await b.click('#nav a[data-page="6"]');
    await b.until(`${MAP} === 'seven'`, 'the last page');
    assert.equal(await b.ev(`document.getElementById('next').disabled`), false, 'one more stop after the last page');
    await b.click('#next');
    await b.until(`document.body.dataset.view === 'glossary'`, 'the glossary');
    assert.equal(await b.ev('location.pathname'), '/first-story/en/glossary/');
    assert.equal(await b.ev(shown('.stage')), false);
    assert.equal(await b.ev(MAP), 'seven', 'the engine is not called');
    assert.deepEqual(await b.ev(`[...document.querySelectorAll('#terms a')].map(a => a.textContent)`), ['Cart', 'Pippin']);
    assert.equal(await b.ev(H2('#story')), 'Cart', 'the first term');
    assert.match(await b.ev(`document.getElementById('story').textContent`), /Appears on.*Two/s);
    assert.equal(await b.ev(`document.querySelector('#nav [aria-current]').dataset.page`), 'glossary');
    assert.equal(await b.ev(`getComputedStyle(document.querySelector('.ctl')).display`), 'none', 'no Back and Next on the glossary');
    assert.equal(await b.ev('document.title'), 'Cart - Glossary - The first story');
  });
  await step('a term of the list shows its entry at an address of its own, and the back button returns', async () => {
    await b.click('#terms a[data-gterm="apple-kind"]');
    assert.equal(await b.ev(H2('#story')), 'Pippin');
    assert.equal(await b.ev('location.pathname + location.hash'), '/first-story/en/glossary/#term-apple-kind');
    await b.ev('history.back()');
    await b.until(`${H2('#story')} === 'Cart'`, 'the entry before');
    await b.ev('history.back()');
    await b.until(`${MAP} === 'seven' && !document.body.dataset.view`, 'the last page');
    assert.equal(await b.ev(shown('.stage')), true);
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await b.until(`document.body.dataset.view === 'glossary'`, 'the glossary by the forward key');
    await b.click('#terms a[data-gterm="apple-kind"]');
    await b.click('#story .appears a');
    await b.until(`${MAP} === 'one' && !document.body.dataset.view`, 'a page the entry appears on');
    assert.equal(await b.ev('location.pathname + location.hash'), '/first-story/en/one/');
    assert.deepEqual(b.events.filter(e => e.startsWith('error')), []);
  });
  await step('the glossary\'s own address asks for its two parts and no chunk, and the engine mounts on the first page opened', async () => {
    await b.open(`${at3}/en/glossary/#term-apple-kind`);
    await b.until(`${H2('#story')} === 'Pippin' && document.querySelectorAll('#story h2').length === 1`, 'the entry the address names');
    assert.deepEqual(parts(b.requests).sort(), ['core.js', 'glossary.en.js', 'glossary.js', 'lang/en.js']);
    assert.equal(await b.ev(MAP), '', 'no picture is drawn');
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    await b.until(`${MAP} === 'seven'`, 'the last page, with the engine mounted');
    assert.equal(await b.ev('location.pathname + location.hash'), '/first-story/en/seven/');
    assert.deepEqual(b.events.filter(e => e.startsWith('error')), []);
  });
  await step('a change of language on the glossary and with an entry open draws both in the new language', async () => {
    await b.click('#next');
    await b.until(`document.body.dataset.view === 'glossary'`, 'the glossary');
    await b.ev(`(() => { const s = document.getElementById('lang'); s.value = 'tr'; s.dispatchEvent(new Event('change')); })()`);
    await b.until(`document.documentElement.lang === 'tr' && location.pathname === '/first-story/tr/glossary/'`, 'the glossary in Turkish');
    assert.equal(await b.ev(`document.querySelector('#nav a.gl').textContent`), 'Sözlük');
    await b.click('#nav a[data-page="0"]');
    await b.until(`${MAP} === 'one'`, 'the first page');
    await b.click('#story a.term'); await b.until(shown('#entry'), 'the entry');
    await b.ev(`(() => { const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change')); })()`);
    await b.until(`document.documentElement.lang === 'en' && ${shown('#entry')} && document.querySelector('#entry .date').textContent === 'Glossary'`, 'the open entry in English');
    assert.deepEqual(b.events.filter(e => e.startsWith('error')), []);
  });
  await step('on a phone the entry lies over the text, and the glossary\'s tabs are its terms and its entry', async () => {
    await b.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 800, deviceScaleFactor: 2, mobile: true });
    await b.open(`${at3}/en/one/`);
    await b.until(`${MAP} === 'one'`, 'the first page');
    await b.click('#tab-text');
    await b.click('#story a.term'); await b.until(shown('#entry-text'), 'the entry');
    assert.ok(await b.ev(`(() => { const e = document.getElementById('entry-text').getBoundingClientRect(), t = document.getElementById('story').getBoundingClientRect(); return Math.abs(e.top - t.top) < 2 && Math.abs(e.height - t.height) < 2; })()`), 'over the text, as large');
    await b.click('#entry-close');
    await b.click('#contents'); await b.click('#nav a.gl');
    await b.until(`document.body.dataset.view === 'glossary'`, 'the glossary');
    assert.deepEqual(await b.ev(`[document.getElementById('tab-map').textContent, document.getElementById('tab-text').textContent]`), ['Terms', 'Entry']);
    assert.equal(await b.ev(shown('#terms')), true); assert.equal(await b.ev(shown('#story')), false);
    await b.click('#terms a[data-gterm="apple-kind"]');
    assert.equal(await b.ev(shown('#story')), true); assert.equal(await b.ev(shown('#terms')), false);
    assert.equal(await b.ev(`document.getElementById('here').textContent`), 'Pippin');
    await b.click('#prev');
    await b.until(`${MAP} === 'seven'`, 'the last page');
    assert.equal(await b.ev(`document.getElementById('tab-map').textContent`), 'View');
    assert.deepEqual(b.events.filter(e => e.startsWith('error')), []);
    await b.send('Emulation.clearDeviceMetricsOverride');
  });
  server3.close();
  console.log(`${passed} steps passed`);
} finally { b.close(); server.close(); }
