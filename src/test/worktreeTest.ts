import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  changedFiles,
  collectTargets,
  commitFiles,
  commitsAhead,
  commitsBetween,
  listWorktrees,
  mergeBase,
  worktreeCreatedAt,
  worktreeIn,
  type Worktree,
  parseNameStatusZ,
  parseWorktreeList,
} from '../worktrees';

// Parser: `git worktree list --porcelain`.
const list = parseWorktreeList(
  [
    'worktree /repo',
    'HEAD 1111111',
    'branch refs/heads/main',
    '',
    'worktree /repo-wt',
    'HEAD 2222222',
    'branch refs/heads/feat/x',
    '',
    'worktree /repo-detached',
    'HEAD 3333333',
    'detached',
    '',
    'worktree /repo-locked',
    'HEAD 4444444',
    'branch refs/heads/old',
    'locked',
    '',
  ].join('\n'),
);
assert.deepStrictEqual(
  list.map((w) => ({ path: w.path, branch: w.branch, main: w.main, detached: w.detached, locked: w.locked })),
  [
    { path: '/repo', branch: 'main', main: true, detached: false, locked: false },
    { path: '/repo-wt', branch: 'feat/x', main: false, detached: false, locked: false },
    { path: '/repo-detached', branch: undefined, main: false, detached: true, locked: false },
    { path: '/repo-locked', branch: 'old', main: false, detached: false, locked: true },
  ],
);
assert.deepStrictEqual(parseWorktreeList(''), []);
console.log('✓ worktree list parsing');

// Parser: `git diff --name-status -z` (renames carry two paths).
assert.deepStrictEqual(parseNameStatusZ('M\0a.ts\0A\0b.ts\0D\0c.ts\0R100\0old.ts\0new.ts\0'), [
  { status: 'M', path: 'a.ts' },
  { status: 'A', path: 'b.ts' },
  { status: 'D', path: 'c.ts' },
  { status: 'R', path: 'new.ts', oldPath: 'old.ts' },
]);
assert.deepStrictEqual(parseNameStatusZ(''), []);
console.log('✓ name-status parsing');

// A real repository with a worktree: the checkouts to review, and what the branch adds.
async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wt-'));
  fs.mkdirSync(path.join(tmp, 'repo'));
  const repo = fs.realpathSync(path.join(tmp, 'repo'));
  const wtPath = path.join(tmp, 'wt');
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'v1\n');
  git(repo, 'add', 'a.txt');
  git(repo, 'commit', '-q', '-m', 'first');
  const first = git(repo, 'rev-parse', 'HEAD').trim();

  git(repo, 'worktree', 'add', '-q', '-b', 'feat/x', wtPath);
  const wt = fs.realpathSync(wtPath);
  // A worktree left over from an earlier session: it is still on disk, but not part of this one.
  git(repo, 'worktree', 'add', '-q', '-b', 'old/y', path.join(tmp, 'old'));
  const stale = fs.realpathSync(path.join(tmp, 'old'));
  fs.writeFileSync(path.join(wt, 'a.txt'), 'v2\n');
  fs.writeFileSync(path.join(wt, 'b.txt'), 'new\n');
  git(wt, 'add', 'a.txt', 'b.txt');
  git(wt, 'commit', '-q', '-m', 'work in the worktree');
  const second = git(wt, 'rev-parse', 'HEAD').trim();

  const worktrees = await listWorktrees(repo);
  assert.ok(worktrees, 'the worktrees of a real repo');
  assert.deepStrictEqual(worktrees.map((w) => ({ path: w.path, branch: w.branch, main: w.main })), [
    { path: repo, branch: 'main', main: true },
    { path: stale, branch: 'old/y', main: false },
    { path: wt, branch: 'feat/x', main: false },
  ]);
  // The same list from inside the worktree: they share one repository.
  assert.deepStrictEqual((await listWorktrees(wt))?.map((w) => w.path), [repo, stale, wt]);

  // Only the main checkout: the worktrees don't belong to this session.
  const plain = await collectTargets(repo);
  assert.deepStrictEqual(plain?.map((t) => t.path), [repo], 'no worktree without a session');
  // The session's worktree is offered, with its branch and how far it is ahead.
  const targets = await collectTargets(repo, { sessionPaths: [wt] });
  assert.ok(targets, 'targets for a repo with a worktree');
  assert.deepStrictEqual(
    targets.map((t) => ({ path: t.path, branch: t.branch, main: t.main, current: t.current, base: t.base, ahead: t.ahead })),
    [
      { path: repo, branch: 'main', main: true, current: true, base: undefined, ahead: undefined },
      { path: wt, branch: 'feat/x', main: false, current: false, base: 'main', ahead: 1 },
    ],
  );
  // A worktree created during the session is offered, even when nothing points at it: the agents
  // create those themselves, outside Herdr.
  const created = await worktreeCreatedAt(repo);
  assert.ok(created.get(wt), 'git knows when the worktree was created');
  assert.deepStrictEqual((await collectTargets(repo, { sessionStart: created.get(wt)! - 1000 }))?.map((t) => t.path), [repo, stale, wt]);
  assert.deepStrictEqual((await collectTargets(repo, { sessionStart: created.get(wt)! + 60_000 }))?.map((t) => t.path), [repo]);
  // A worktree of an earlier session stays out, even when the session has another one.
  assert.deepStrictEqual((await collectTargets(repo, { sessionPaths: [wt] }))?.map((t) => t.path), [repo, wt]);
  assert.deepStrictEqual((await collectTargets(repo, { sessionPaths: [wt, stale] }))?.map((t) => t.path), [repo, stale, wt]);
  // Started from the worktree, the worktree is the current checkout and main is the other one.
  const fromWt = await collectTargets(wt, { sessionPaths: [wt] });
  assert.deepStrictEqual(fromWt?.map((t) => t.current), [false, true]);
  // A subdirectory of a checkout still counts as that checkout.
  fs.mkdirSync(path.join(wt, 'sub'));
  assert.deepStrictEqual((await collectTargets(path.join(wt, 'sub'), { sessionPaths: [wt] }))?.map((t) => t.current), [false, true]);
  assert.strictEqual(await collectTargets(path.join(tmp, 'not-a-repo'), { sessionPaths: [wt] }), undefined);

  const mb = await mergeBase(repo, 'main', 'feat/x');
  assert.strictEqual(mb, first, 'the merge base of main and the worktree branch');
  assert.strictEqual(await commitsAhead(repo, 'main', 'feat/x'), 1);
  assert.strictEqual(await commitsAhead(wt, 'main', 'feat/x'), 1);
  assert.deepStrictEqual(await changedFiles(repo, mb!, 'feat/x'), [
    { status: 'M', path: 'a.txt' },
    { status: 'A', path: 'b.txt' },
  ]);
  assert.deepStrictEqual(await commitsBetween(repo, mb!, 'feat/x'), [{ sha: second, subject: 'work in the worktree' }]);
  const commit = await commitFiles(repo, second);
  assert.strictEqual(commit?.parent, first);
  assert.deepStrictEqual(commit?.files, [
    { status: 'M', path: 'a.txt' },
    { status: 'A', path: 'b.txt' },
  ]);
  console.log('✓ worktrees of a real repo: targets, merge base, branch changes');

// The worktree an agent's output mentions: Codex shows it in its status bar, other agents mention
// the path when they read or edit a file in it.
const home = '/Users/kelly';
const mainWt: Worktree = { path: `${home}/repo`, branch: 'main', head: 'a', detached: false, locked: false, main: true };
const codexWt: Worktree = { path: `${home}/.codex/worktrees/8d95/stock-trader`, branch: 'fix/x', head: 'b', detached: false, locked: false, main: false };
const paperWt: Worktree = { path: `${home}/repo/.paperclip/worktrees/fix/trade-executor`, branch: 'fix/trade-executor', head: 'c', detached: false, locked: false, main: false };
const known: Worktree[] = [mainWt, codexWt, paperWt];
assert.strictEqual(
  worktreeIn('GPT-6.2-Sol high · ~/.codex/worktrees/8d95/stock-trader · Show full jobs', known, home)?.path,
  codexWt.path,
  "the status bar's shortened path",
);
assert.strictEqual(
  worktreeIn('Read (/Users/kelly/repo/.paperclip/worktrees/fix/trade-executor/src/server/x.mjs)', known, home)?.path,
  paperWt.path,
  'a file inside the worktree',
);
assert.strictEqual(worktreeIn('cd /Users/kelly/repo', known, home), undefined, 'the main checkout is not the agent\'s worktree');
assert.strictEqual(worktreeIn('nothing to see here', known, home), undefined);
assert.strictEqual(
  worktreeIn('first ~/.codex/worktrees/8d95/stock-trader then ~/.codex/worktrees/8d95/stock-trader', known, home)?.path,
  codexWt.path,
);
console.log('✓ the worktree an agent\'s output mentions');

  fs.rmSync(tmp, { recursive: true, force: true });
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
setTimeout(() => {
  console.error('worktree test timed out');
  process.exit(1);
}, 20000);
