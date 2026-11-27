// "Review changes": the checkout picker (the main checkout and the repository's worktrees) and the
// changes it lists for the chosen one. The vscode module is stubbed, so the flow runs headless.
import * as assert from 'assert';
import * as NodeModule from 'module';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Change = { uri: { fsPath: string }; status: number };
type State = { indexChanges: Change[]; workingTreeChanges: Change[]; untrackedChanges: Change[] };

// ---- the vscode stub ---------------------------------------------------------------
const picks: { items: any[]; title?: string }[] = [];
const commands: { command: string; args: any[] }[] = [];
const messages: string[] = [];
/** Labels the test wants the next picker to answer with, one per picker. */
let wantedLabels: string[] = [];

/** The working tree of each checkout the stubbed git extension knows about. */
const states = new Map<string, State>();

const fakeVscode = {
  Uri: {
    file: (fsPath: string) => ({ fsPath, scheme: 'file', path: fsPath, toString: () => `file://${fsPath}` }),
  },
  QuickPickItemKind: { Separator: -1, Default: 0 },
  extensions: {
    getExtension: (id: string) =>
      id === 'vscode.git' ? { isActive: true, exports: { getAPI: () => gitApi } } : undefined,
  },
  window: {
    showQuickPick: async (items: any[], options?: any) => {
      picks.push({ items, title: options?.title });
      const wanted = wantedLabels.shift();
      return wanted ? items.find((i) => typeof i.label === 'string' && i.label.includes(wanted)) : undefined;
    },
    showInformationMessage: async (m: string) => messages.push(m),
    showWarningMessage: async (m: string) => messages.push(m),
    showErrorMessage: async (m: string) => messages.push(m),
  },
  commands: {
    executeCommand: async (command: string, ...args: any[]) => {
      commands.push({ command, args });
      return undefined;
    },
  },
};

const gitApi = {
  // The worktrees aren't mounted in the editor: Handlr opens them itself.
  getRepository: () => null,
  openRepository: async (uri: any) => {
    // Like the real extension: a folder that isn't a repository isn't opened.
    try {
      execFileSync('git', ['-C', uri.fsPath, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
    return {
      rootUri: uri,
      state: states.get(uri.fsPath) ?? { indexChanges: [], workingTreeChanges: [], untrackedChanges: [] },
      status: async () => {},
    };
  },
  toGitUri: (uri: any, ref: string) => ({ scheme: 'git', path: `${ref}:${uri.fsPath}`, ref }),
};

// The stub has to be in place before review.ts is loaded.
const loader = NodeModule as any;
const load = loader._load;
loader._load = function (request: string, ...rest: any[]) {
  if (request === 'vscode') return fakeVscode;
  return load.call(this, request, ...rest);
};

// ---- real repositories --------------------------------------------------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-rev-'));
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });

fs.mkdirSync(path.join(tmp, 'repo'));
const repo = fs.realpathSync(path.join(tmp, 'repo'));
git(repo, 'init', '-q', '-b', 'main');
fs.writeFileSync(path.join(repo, 'a.txt'), 'v1\n');
git(repo, 'add', 'a.txt');
git(repo, 'commit', '-q', '-m', 'first');
git(repo, 'worktree', 'add', '-q', '-b', 'feat/x', path.join(tmp, 'wt'));
const wt = fs.realpathSync(path.join(tmp, 'wt'));
fs.writeFileSync(path.join(wt, 'a.txt'), 'v2\n');
fs.writeFileSync(path.join(wt, 'b.txt'), 'new\n');
git(wt, 'add', 'a.txt', 'b.txt');
git(wt, 'commit', '-q', '-m', 'work in the worktree');
const mergeBase = git(repo, 'merge-base', 'main', 'feat/x').trim();

// A second repository, without worktrees.
fs.mkdirSync(path.join(tmp, 'plain'));
const plain = fs.realpathSync(path.join(tmp, 'plain'));
git(plain, 'init', '-q', '-b', 'main');
fs.writeFileSync(path.join(plain, 'd.txt'), 'x');
git(plain, 'add', 'd.txt');
git(plain, 'commit', '-q', '-m', 'only commit');

// The worktree has one uncommitted file on top of its commit; the plain repo one too.
states.set(wt, {
  indexChanges: [],
  workingTreeChanges: [{ uri: fakeVscode.Uri.file(path.join(wt, 'c.txt')), status: 0 }],
  untrackedChanges: [],
});
states.set(plain, {
  indexChanges: [],
  workingTreeChanges: [{ uri: fakeVscode.Uri.file(path.join(plain, 'd.txt')), status: 0 }],
  untrackedChanges: [],
});
states.set(repo, {
  indexChanges: [],
  workingTreeChanges: [{ uri: fakeVscode.Uri.file(path.join(repo, 'e.txt')), status: 0 }],
  untrackedChanges: [],
});

async function main() {
  // Loaded after the stub is in place.
  const { reviewChanges } = await import('../review');

  // 1. The space is the main checkout: the picker offers it and the session's worktree.
  wantedLabels = ['feat/x'];
  await reviewChanges(repo, 'the space', { sessionPaths: [wt] });
  assert.strictEqual(picks.length, 2, 'a checkout picker, then the changes');
  const targets = picks[0].items;
  assert.strictEqual(targets.length, 2);
  assert.ok(targets[0].label.includes('main'), `the main checkout is offered: ${targets[0].label}`);
  assert.ok(targets[1].label.includes('feat/x'), `the worktree is offered: ${targets[1].label}`);
  assert.strictEqual(targets[1].description, wt, 'the worktree shows its path');
  assert.match(targets[1].detail ?? '', /1 commit ahead of main/);

  // 2. The worktree's changes: its uncommitted file, its commit and the files the branch changed.
  const labels = picks[1].items.map((i: any) => i.label as string);
  assert.ok(labels.some((l) => l.includes('Uncommitted in feat/x')), `uncommitted section: ${labels.join(' | ')}`);
  assert.ok(labels.some((l) => l.includes('On feat/x')), `the branch section: ${labels.join(' | ')}`);
  assert.ok(labels.includes('c.txt'), 'the uncommitted file');
  assert.ok(labels.includes('a.txt') && labels.includes('b.txt'), 'the files the branch changed');

  // 3. Picking a changed file opens it as a diff of the branch against the merge base.
  picks.length = 0;
  commands.length = 0;
  wantedLabels = ['feat/x', 'a.txt'];
  await reviewChanges(repo, 'the space', { sessionPaths: [wt] });
  const diff = commands.find((c) => c.command === 'vscode.diff');
  assert.ok(diff, 'a diff was opened');
  assert.strictEqual(diff!.args[0].path, `${mergeBase}:${path.join(wt, 'a.txt')}`, 'the merge base on the left');
  assert.strictEqual(diff!.args[1].path, `feat/x:${path.join(wt, 'a.txt')}`, 'the branch on the right');
  assert.match(diff!.args[2] as string, /a\.txt \(main ↔ feat\/x\)/);

  // 4. A repository without worktrees asks nothing: the changes are listed right away.
  picks.length = 0;
  commands.length = 0;
  await reviewChanges(plain, 'the space');
  assert.strictEqual(picks.length, 1, 'only the changes picker');
  assert.ok(picks[0].items.some((i: any) => i.label === 'd.txt'), 'the changed file');
  assert.ok(!picks[0].items.some((i: any) => String(i.label).includes('feat/x')), 'no branch section without a worktree');

  // 5. A worktree of an earlier session is not offered: without the session, only the main checkout.
  picks.length = 0;
  commands.length = 0;
  await reviewChanges(repo, 'the space');
  assert.strictEqual(picks.length, 1, 'no checkout picker without a session worktree');
  assert.ok(picks[0].items.some((i: any) => i.label === 'e.txt'), 'the main checkout\'s changes');
  assert.ok(!picks[0].items.some((i: any) => String(i.label).includes('feat/x')), 'the other session\'s worktree stays out');

  // 6. A worktree created during the session is offered, even when no pane points at it.
  picks.length = 0;
  commands.length = 0;
  wantedLabels = ['feat/x'];
  await reviewChanges(repo, 'the space', { sessionStart: Date.now() - 60_000 });
  assert.strictEqual(picks.length, 2, 'a checkout picker with the session worktree');
  assert.ok(picks[0].items.some((i: any) => String(i.label).includes('feat/x')), 'the worktree is offered');

  // 7. The agent's own worktree: only that one is offered, not the session's.
  picks.length = 0;
  commands.length = 0;
  wantedLabels = ['feat/x'];
  await reviewChanges(repo, 'the space', { agentWorktree: wt });
  assert.strictEqual(picks.length, 2, 'a checkout picker');
  assert.strictEqual(picks[0].items.length, 2, 'the main checkout and the agent worktree only');
  assert.ok(picks[0].items.some((i: any) => String(i.label).includes('feat/x')), 'the agent worktree is offered');

  // 8. A folder that isn't a repository says so.
  picks.length = 0;
  messages.length = 0;
  await reviewChanges(path.join(tmp, 'nothing-here'), 'the space');
  assert.ok(messages.some((m) => m.includes('not inside a git repository')), `the message: ${messages.join(' | ')}`);

  console.log('✓ review: the checkout picker, the worktree’s changes, the branch diff');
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
  console.error('review test timed out');
  process.exit(1);
}, 20000);
