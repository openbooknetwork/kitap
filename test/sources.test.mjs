// kitap sources against a stand-in for the web: a Wikipedia article, a PDF, a page of text, a page a script draws, and
// a second run that keeps what is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { sources } from '../src/index.mjs';
import { botCheck, pageText } from '../src/sources.mjs';

const EXAMPLE = fileURLToPath(new URL('../example/', import.meta.url));
const quiet = () => {};
const LESSON = `<html><head><title>One less</title><script>var a = 1;</script></head><body><h1>One less</h1><p>${'Take one counter away &amp; count again. '.repeat(12)}</p></body></html>`;

// what a site's bot check answers with status 200: longer than a thin page, and none of it the page
const CHECK_PAGE = `<html><head><title>Making sure you're not a bot!</title></head><body><h1>Making sure you&#39;re not a bot!</h1><p>Loading...</p><p>${'You are seeing this because the administrator of this website has set up Anubis. '.repeat(8)}</p></body></html>`;

function project(lists) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kitap-'));
  fs.cpSync(EXAMPLE, root, { recursive: true });
  for (const [name, urls] of Object.entries(lists)) fs.writeFileSync(path.join(root, 'content/first-story', name), urls.join('\n'));
  return root;
}
function web(calls) {
  return async url => {
    calls.push(url);
    const body = text => ({ ok: true, text: async () => text, arrayBuffer: async () => Buffer.from(text) });
    if (url.includes('title=Old_name')) return body('#REDIRECT [[New name]]');
    if (url.includes('title=New_name')) return body('{{Infobox city|name=New<ref>a</ref>}}\nThe article.');
    if (url.endsWith('.pdf')) return body('%PDF-1.7 bytes');
    if (url.endsWith('/drawn')) return body('<html><body><div id="app"></div><script>draw()</script></body></html>');
    if (url.endsWith('/gone')) return { ok: false, status: 404 };
    if (url.endsWith('/guarded')) return body(CHECK_PAGE);
    return body(LESSON);
  };
}

test('sources saves an article, a PDF and a page per list, reports what failed, and keeps what is there', async () => {
  const root = project({
    'wikipedia.urls': ['# the article', 'https://en.wikipedia.org/wiki/Old_name'],
    'references.urls': ['https://www.example.org/lessons/one-less?a=teacher # the lesson', 'https://example.org/files/guide.pdf', 'https://example.org/drawn', 'https://example.org/gone'],
  });
  const dir = path.join(root, 'content/first-story'), calls = [], lines = [];
  const run = fetch => sources({ root, story: 'first-story', log: l => lines.push(l), fetch, pause: 0, pdftotext: 'no-such-binary' });
  const first = await run(web(calls));
  assert.deepEqual(first.written, ['content/first-story/.references/example.org-lessons-one-less-a-teacher.txt', 'content/first-story/.references/example.org-files-guide.pdf', 'content/first-story/.wikipedia/Old_name.wiki']);
  assert.deepEqual(first.failed, ['https://example.org/drawn', 'https://example.org/gone']);
  assert.match(fs.readFileSync(path.join(dir, '.references/example.org-lessons-one-less-a-teacher.txt'), 'utf8'), /^https:\/\/www\.example\.org\/lessons\/one-less\?a=teacher\n\nOne less\nOne less\nTake one counter away & count again\./);
  assert.equal(fs.readFileSync(path.join(dir, '.wikipedia/Old_name.wiki'), 'utf8'), '{{Infobox city|name=New<ref>a</ref>}}\nThe article.');
  assert.match(fs.readFileSync(path.join(dir, '.wikipedia/Old_name.infobox.txt'), 'utf8'), /\{\{Infobox city\|name=New\}\}/);
  const log = lines.join('\n');
  assert.match(log, /save it from a browser as content\/first-story\/\.references\/example\.org-drawn\.html/);
  assert.match(log, /the site answered 404: save it from a browser as content\/first-story\/\.references\/example\.org-gone\.html or \.pdf/);
  assert.match(log, /brew install poppler/);

  // the drawn page arrives by hand, and the second run asks the web for the missing page alone
  fs.writeFileSync(path.join(dir, '.references/example.org-drawn.html'), LESSON);
  const again = [], second = await run(web(again));
  assert.deepEqual(again, ['https://example.org/gone']);
  assert.equal(second.kept.length, 4);
  assert.ok(fs.existsSync(path.join(dir, '.references/example.org-drawn.txt')));
});

test('sources reads a folder that has no story.yaml yet, and names a folder without a list', async () => {
  const root = project({});
  await assert.rejects(sources({ root, story: 'first-story', log: quiet }), /has no \.urls file: list the URLs one per line in content\/first-story\/references\.urls/);
  await assert.rejects(sources({ root, story: 'no-story', log: quiet }), /"no-story" is not a folder under content/);
  fs.mkdirSync(path.join(root, 'content/planned'));
  fs.writeFileSync(path.join(root, 'content/planned/references.urls'), 'https://example.org/lesson\n');
  const { written } = await sources({ root, story: 'planned', log: quiet, fetch: web([]), pause: 0 });
  assert.deepEqual(written, ['content/planned/.references/example.org-lesson.txt']);
});

test('sources fails a bot check that a site answers in place of the page, fetched, kept or saved by hand', async () => {
  const root = project({ 'references.urls': ['https://example.org/guarded', 'https://example.org/lessons/anubis'] });
  const dir = path.join(root, 'content/first-story/.references'), lines = [];
  const run = () => sources({ root, story: 'first-story', log: l => lines.push(l), fetch: web([]), pause: 0 });
  const first = await run();
  assert.deepEqual(first.failed, ['https://example.org/guarded']);
  assert.deepEqual(first.written, ['content/first-story/.references/example.org-lessons-anubis.txt']);
  assert.ok(!fs.existsSync(path.join(dir, 'example.org-guarded.txt')));
  assert.match(lines.join('\n'), /FAILED https:\/\/example\.org\/guarded\n\s+the site answered with a bot check in place of the page: save it from a browser/);

  // a check that an earlier version kept as the page's text is taken away and the page asked for again
  fs.writeFileSync(path.join(dir, 'example.org-guarded.txt'), `https://example.org/guarded\n\n${pageText(CHECK_PAGE)}\n`);
  lines.length = 0;
  const second = await run();
  assert.deepEqual(second.failed, ['https://example.org/guarded']);
  assert.deepEqual(second.kept, ['content/first-story/.references/example.org-lessons-anubis.txt']);
  assert.ok(!fs.existsSync(path.join(dir, 'example.org-guarded.txt')));
  // it is moved and named, never deleted: a person may have written the file
  assert.match(fs.readFileSync(path.join(dir, 'example.org-guarded.txt.bot-check'), 'utf8'), /Making sure you're not a bot/);
  assert.match(lines.join('\n'), /moved content\/first-story\/\.references\/example\.org-guarded\.txt to .*\.txt\.bot-check/);

  // the check saved by hand as .html is no page either, and the page itself is
  fs.writeFileSync(path.join(dir, 'example.org-guarded.html'), CHECK_PAGE);
  lines.length = 0;
  assert.deepEqual((await run()).failed, ['https://example.org/guarded']);
  assert.match(lines.join('\n'), /example\.org-guarded\.html holds a bot check and not the page/);
  // so is a saved page with next to no text, as a fetched one is
  fs.writeFileSync(path.join(dir, 'example.org-guarded.html'), '<html><title>Just a moment...</title><body><noscript>Enable JavaScript</noscript></body></html>');
  lines.length = 0;
  assert.deepEqual((await run()).failed, ['https://example.org/guarded']);
  assert.match(lines.join('\n'), /example\.org-guarded\.html holds \d+ characters of text/);
  fs.writeFileSync(path.join(dir, 'example.org-guarded.html'), LESSON);
  const last = await run();
  assert.deepEqual(last.failed, []);
  assert.equal(last.kept.length, 2);
});

test('a bot check is known by what it says, and a real page is not taken for one', () => {
  const long = 'The article goes on. '.repeat(300);
  assert.equal(botCheck(`Making sure you're not a bot! ${long}`), false);
  for (const said of ['Making sure you’re not a bot!', 'Oh noes! Protected by Anubis from Techaro', 'Verify you are human by completing the action below',
    "Let's confirm you are human", 'Performing security verification', 'Are you a robot?', 'Pardon Our Interruption',
    'Our systems have detected unusual traffic from your computer network', 'Attention Required! | Cloudflare'])
    assert.equal(botCheck(`${said}\n${'More of the check. '.repeat(30)}`), true, said);
  // ordinary English that a check also says, in a short real page
  for (const said of ['"Just a moment..." said the general, and rode on.', 'The traffic on the road was unusual that day.', 'Anubis was the god of the dead.'])
    assert.equal(botCheck(`${said} ${'The page goes on. '.repeat(30)}`), false, said);
  // the line of the URL above a kept text does not count in its length
  const check = `Making sure you're not a bot! ${'x'.repeat(3950)}`;
  assert.equal(botCheck(`https://example.org/${'a'.repeat(100)}\n\n${check}\n`), true);
});
