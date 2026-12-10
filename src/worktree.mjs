// kitap worktree <story>: a git worktree for the story's branch, beside the main checkout, set up to work in. A story
// is made on the branch named by its id. A second run does what the first left undone.
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { storyFolders } from './folders.mjs';
import { mb, plural } from './util.mjs';

const FETCH_MS = 30000;
const DONE = path.join('node_modules', '.kitap-worktree'); // written when the install ended well

// git in dir: its output, or null where it fails and may is set, else an error with what git said
function git(dir, args, { may = false, timeout } = {}) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout, maxBuffer: 1 << 28, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (r.status === 0) return r.stdout;
  if (may) return null;
  throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.error?.message || '').trim()}`);
}

// the worktrees of the repository, the main checkout first: [{ dir, branch }]
function worktrees(cwd) {
  return git(cwd, ['worktree', 'list', '--porcelain']).split('\n\n').filter(Boolean).map(block => ({
    dir: block.match(/^worktree (.*)$/m)[1],
    branch: block.match(/^branch refs\/heads\/(.*)$/m)?.[1] ?? null,
  }));
}

// a program run in dir with its output shown: an error where it fails
function shown(cmd, args, { cwd, env }) {
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed in ${cwd}`);
}

// The files below the given folders of main that git ignores there, cloned into tree where tree has none by that
// path. A clone shares its bytes with the original where the disk can, so it costs no room. Main keeps its files:
// git worktree remove deletes a worktree's ignored files, so they are never the one copy.
function cloneIgnored(main, tree, folders) {
  const here = folders.filter(f => fs.existsSync(path.join(main, f)));
  if (!here.length) return { files: 0, bytes: 0 };
  const out = git(main, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', ...here]);
  let files = 0, bytes = 0;
  for (const rel of out.split('\0').filter(Boolean)) {
    const from = path.join(main, rel), to = path.join(tree, rel);
    const stat = fs.lstatSync(from);
    if (fs.lstatSync(to, { throwIfNoEntry: false }) || !(stat.isFile() || stat.isSymbolicLink())) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (stat.isSymbolicLink()) { fs.symlinkSync(fs.readlinkSync(from), to); continue; }
    fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
    fs.utimesSync(to, stat.atime, stat.mtime);
    files++; bytes += stat.size;
  }
  return { files, bytes };
}

// run(cmd, args, { cwd, env }) runs npm, for a test to stand in. Returns { dir, branch, made, cloned }.
export function worktree({ story, cwd = process.cwd(), log = console.log, run = shown } = {}) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(story ?? '') || story === 'main' || story === 'master') throw new Error(`"${story}" is no story id: small letters, digits and dashes, and not main`);
  const trees = worktrees(cwd);
  const main = trees[0].dir;
  const target = path.join(path.dirname(main), `${path.basename(main)}-${story}`);
  if (trees[0].branch === story) throw new Error(`the main checkout "${main}" is on the branch ${story}: commit or set aside its work, run git -C "${main}" switch main, then run this again`);

  let dir = trees.find(t => t.branch === story)?.dir;
  if (dir && !fs.existsSync(path.join(dir, '.git'))) throw new Error(`git lists a worktree of ${story} at "${dir}", and the folder is gone: run git -C "${main}" worktree prune, then run this again`);
  const made = !dir;
  if (!dir) {
    if (fs.existsSync(target)) throw new Error(`${target} is there and is no worktree of the branch ${story}`);
    const fetched = !git(main, ['remote']).split('\n').includes('origin') || git(main, ['fetch', 'origin'], { may: true, timeout: FETCH_MS }) !== null;
    const has = ref => git(main, ['rev-parse', '--verify', '--quiet', ref], { may: true }) !== null;
    if (has(`refs/heads/${story}`)) git(main, ['worktree', 'add', target, story]);
    else if (has(`refs/remotes/origin/${story}`)) git(main, ['worktree', 'add', '--track', '-b', story, target, `origin/${story}`]);
    else {
      // a branch that another machine pushed must not get a second start here
      if (!fetched) throw new Error(`no branch ${story} here, and origin did not answer, so it may be there: run this again when it does`);
      const base = ['origin/main', 'main', 'origin/master', 'master'].find(b => has(b.startsWith('origin/') ? `refs/remotes/${b}` : `refs/heads/${b}`));
      if (!base) throw new Error(`no branch ${story}, and no main to start it from`);
      git(main, ['worktree', 'add', '--no-track', '-b', story, target, base]);
      log(`new branch ${story}, from ${base}`);
    }
    dir = target;
  }

  // the story's folder, at any depth below content/, as the worktree or the main checkout has it
  const rel = root => { const d = storyFolders(path.join(root, 'content'), p => path.relative(root, p)).get(story); return d ? path.relative(root, d) : null; };
  const folder = rel(dir) ?? rel(main) ?? path.join('content', story);
  const cloned = cloneIgnored(main, dir, [...new Set([folder, path.join('content', 'shared')])]);
  if (cloned.files) log(`${plural(cloned.files, 'ignored file')} cloned from ${main}, ${mb(cloned.bytes)}`);

  const pkgFile = path.join(dir, 'package.json');
  if (fs.existsSync(pkgFile)) {
    const env = { ...process.env, KITAP_MAIN: main, KITAP_STORY: story };
    if (!fs.existsSync(path.join(dir, DONE))) {
      run('npm', [fs.existsSync(path.join(dir, 'package-lock.json')) ? 'ci' : 'install'], { cwd: dir, env });
      fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
      fs.writeFileSync(path.join(dir, DONE), '');
    }
    // the book's own setup: its Python, its packs, its servers
    if (JSON.parse(fs.readFileSync(pkgFile, 'utf8')).scripts?.worktree) run('npm', ['run', 'worktree', '--', story], { cwd: dir, env });
  }
  log(`${made ? 'made' : 'set up'}: ${dir}, on the branch ${story}\ncd "${dir}"`);
  return { dir, branch: story, made, cloned };
}
