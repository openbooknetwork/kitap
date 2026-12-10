// kitap worktree against a repository made for the test: the branch, the folder, the ignored files and the setup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { worktree } from '../src/worktree.mjs';

const quiet = () => {};
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// a book on main with one story, and what git ignores of it; pkg is its package.json
function book(pkg = null) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kitap-wt-')));
  const main = path.join(root, 'book');
  fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'config', 'user.email', 'test@example.org');
  git(main, 'config', 'user.name', 'Test');
  write(path.join(main, '.gitignore'), '.references/\nimage.jpg\nnode_modules/\n');
  write(path.join(main, 'content/tale/story.yaml'), 'title: Tale\n');
  if (pkg) write(path.join(main, 'package.json'), JSON.stringify(pkg));
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'first');
  write(path.join(main, 'content/tale/.references/a.txt'), 'read');
  write(path.join(main, 'content/shared/images/sea/image.jpg'), 'jpg');
  write(path.join(main, 'content/other/.references/b.txt'), 'not the tale');
  return { root, main };
}

test('a new branch from main, in a folder beside the main checkout, with the story\'s ignored files', () => {
  const { root, main } = book();
  const made = worktree({ story: 'tale', cwd: main, log: quiet });
  assert.equal(made.dir, path.join(root, 'book-tale'));
  assert.equal(made.made, true);
  assert.equal(git(made.dir, 'branch', '--show-current').trim(), 'tale');
  assert.equal(fs.readFileSync(path.join(made.dir, 'content/tale/.references/a.txt'), 'utf8'), 'read');
  assert.ok(fs.existsSync(path.join(made.dir, 'content/shared/images/sea/image.jpg')));
  assert.ok(!fs.existsSync(path.join(made.dir, 'content/other')), 'another story\'s files stay');
  assert.ok(fs.existsSync(path.join(main, 'content/tale/.references/a.txt')), 'main keeps its files');
  assert.equal(git(main, 'branch', '--show-current').trim(), 'main');
});

test('a second run goes on: it clones what is new and keeps what the worktree has', () => {
  const { main } = book();
  const first = worktree({ story: 'tale', cwd: main, log: quiet });
  fs.writeFileSync(path.join(first.dir, 'content/tale/.references/a.txt'), 'changed here');
  write(path.join(main, 'content/tale/.references/c.txt'), 'later');
  const second = worktree({ story: 'tale', cwd: first.dir, log: quiet }); // from the worktree itself
  assert.equal(second.made, false);
  assert.equal(second.dir, first.dir);
  assert.equal(second.cloned.files, 1);
  assert.equal(fs.readFileSync(path.join(first.dir, 'content/tale/.references/a.txt'), 'utf8'), 'changed here');
});

test('a branch that is there is used, and one on origin alone is tracked', () => {
  const { root, main } = book();
  git(main, 'branch', 'tale');
  assert.equal(worktree({ story: 'tale', cwd: main, log: quiet }).made, true);
  const origin = path.join(root, 'origin.git');
  git(root, 'clone', '-q', '--bare', main, origin);
  git(origin, 'branch', 'saga', 'main');
  git(main, 'remote', 'add', 'origin', origin);
  const saga = worktree({ story: 'saga', cwd: main, log: quiet });
  assert.equal(git(saga.dir, 'rev-parse', '--abbrev-ref', 'saga@{upstream}').trim(), 'origin/saga');
});

test('the install and the book\'s own setup run in the worktree, the second run without the install', () => {
  const { main } = book({ scripts: { worktree: 'true' } });
  const calls = [];
  const run = (cmd, args, { cwd, env }) => {
    calls.push([cmd, ...args, path.basename(cwd), env.KITAP_MAIN === main].join(' '));
  };
  worktree({ story: 'tale', cwd: main, log: quiet, run });
  assert.deepEqual(calls, ['npm install book-tale true', 'npm run worktree -- tale book-tale true']);
  worktree({ story: 'tale', cwd: main, log: quiet, run });
  assert.equal(calls.length, 3);
  assert.equal(calls[2], 'npm run worktree -- tale book-tale true');
});

test('what it refuses', () => {
  const { root, main } = book();
  assert.throws(() => worktree({ story: 'main', cwd: main, log: quiet }), /no story id/);
  assert.throws(() => worktree({ story: '../x', cwd: main, log: quiet }), /no story id/);
  fs.mkdirSync(path.join(root, 'book-tale'));
  assert.throws(() => worktree({ story: 'tale', cwd: main, log: quiet }), /is no worktree/);
  fs.rmdirSync(path.join(root, 'book-tale'));
  const gone = worktree({ story: 'gone', cwd: main, log: quiet }).dir;
  fs.rmSync(gone, { recursive: true });
  assert.throws(() => worktree({ story: 'gone', cwd: main, log: quiet }), /worktree prune/);
  git(main, 'remote', 'add', 'origin', path.join(root, 'no-such.git'));
  assert.throws(() => worktree({ story: 'elsewhere', cwd: main, log: quiet }), /origin did not answer/);
  git(main, 'switch', '-q', '-c', 'tale');
  assert.throws(() => worktree({ story: 'tale', cwd: main, log: quiet }), /main checkout .* is on the branch tale/);
});
