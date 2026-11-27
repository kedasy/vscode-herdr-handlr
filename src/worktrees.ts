// The git worktrees of a repository: the main checkout plus the linked worktrees Herdr creates for
// agents (~/.herdr/worktrees/<repo>/<branch>) and the ones agents create themselves. Read with the
// git CLI, so it also works for checkouts that aren't mounted in VS Code.
// No vscode imports (testable standalone).
import * as fs from 'fs';
import * as path from 'path';
import { gitRun } from './gitInfo';

export interface Worktree {
  /** Absolute path of the checkout. */
  path: string;
  /** Branch checked out there ("main", "feat/x"); undefined for a detached HEAD. */
  branch?: string;
  /** Commit the checkout is on. */
  head?: string;
  detached?: boolean;
  locked?: boolean;
  /** The repository's main checkout (git lists it first). */
  main: boolean;
}

/** A file that changed between two revisions. */
export interface FileChange {
  /** Git's status letter: A (added), M (modified), D (deleted), R (renamed), C (copied), ... */
  status: string;
  /** Path relative to the repository root. */
  path: string;
  /** The old path of a rename or a copy. */
  oldPath?: string;
}

/** A checkout that can be reviewed: the repository's main checkout or one of its worktrees. */
export interface Target {
  /** Absolute path of the checkout. */
  path: string;
  /** The branch checked out there. */
  branch?: string;
  /** The repository's main checkout. */
  main: boolean;
  /** The checkout the review was started from. */
  current: boolean;
  /** The branch the worktree's commits are compared against (the main checkout's branch). */
  base?: string;
  /** How many commits the branch has on top of `base`. */
  ahead?: number;
}

/** Parses `git worktree list --porcelain`. */
export function parseWorktreeList(out: string): Worktree[] {
  const worktrees: Worktree[] = [];
  let current: Worktree | undefined;
  const flush = () => {
    if (current) worktrees.push(current);
    current = undefined;
  };
  for (const line of out.split('\n')) {
    if (!line.trim()) {
      flush();
      continue;
    }
    const space = line.indexOf(' ');
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? '' : line.slice(space + 1);
    switch (key) {
      case 'worktree':
        flush();
        current = { path: value, main: false, detached: false, locked: false };
        break;
      case 'HEAD':
        if (current) current.head = value;
        break;
      case 'branch':
        if (current) current.branch = value.replace(/^refs\/heads\//, '');
        break;
      case 'detached':
        if (current) current.detached = true;
        break;
      case 'locked':
        if (current) current.locked = true;
        break;
      default:
        break; // "prunable <reason>" and anything git adds later
    }
  }
  flush();
  worktrees.forEach((w, i) => (w.main = i === 0));
  return worktrees;
}

/** Parses `git diff --name-status -z` (NUL separated, renames carry two paths). */
export function parseNameStatusZ(out: string): FileChange[] {
  const parts = out.split('\0');
  if (parts.length && parts[parts.length - 1] === '') parts.pop();
  const changes: FileChange[] = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    if (!status) continue;
    const letter = status[0];
    if (letter === 'R' || letter === 'C') {
      const oldPath = parts[i++];
      const newPath = parts[i++];
      if (newPath === undefined) break;
      changes.push({ status: letter, path: newPath, oldPath });
    } else {
      const p = parts[i++];
      if (p === undefined) break;
      changes.push({ status: letter, path: p });
    }
  }
  return changes;
}

/** The worktrees of the repository that contains `cwd` (the main checkout first). */
export async function listWorktrees(cwd: string): Promise<Worktree[] | undefined> {
  const out = await gitRun(cwd, ['worktree', 'list', '--porcelain']);
  return out === undefined ? undefined : parseWorktreeList(out);
}

/** The root of the checkout that contains `cwd` (the worktree's own root, not the repository's). */
export async function toplevel(cwd: string): Promise<string | undefined> {
  const out = await gitRun(cwd, ['rev-parse', '--show-toplevel']);
  return out?.trim() || undefined;
}

/** The commit two branches share (their merge base). */
export async function mergeBase(cwd: string, a: string, b: string): Promise<string | undefined> {
  const out = await gitRun(cwd, ['merge-base', a, b]);
  return out?.trim() || undefined;
}

/** How many commits `branch` has that `base` doesn't. */
export async function commitsAhead(cwd: string, base: string, branch: string): Promise<number | undefined> {
  const out = await gitRun(cwd, ['rev-list', '--count', `${base}..${branch}`]);
  const n = Number(out?.trim());
  return Number.isFinite(n) ? n : undefined;
}

/** The files that changed between two revisions. */
export async function changedFiles(cwd: string, from: string, to: string): Promise<FileChange[] | undefined> {
  const out = await gitRun(cwd, ['diff', '--name-status', '-z', '--find-renames', from, to]);
  return out === undefined ? undefined : parseNameStatusZ(out);
}

/** The commits `to` has that `from` doesn't (newest first). */
export async function commitsBetween(
  cwd: string,
  from: string,
  to: string,
): Promise<{ sha: string; subject: string }[] | undefined> {
  const out = await gitRun(cwd, ['log', '--format=%H%x09%s', `${from}..${to}`]);
  if (out === undefined) return undefined;
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, ...rest] = line.split('\t');
      return { sha, subject: rest.join('\t') };
    });
}

/** The files a commit changed, and the commit before it (its parent). */
export async function commitFiles(cwd: string, sha: string): Promise<{ parent?: string; files: FileChange[] } | undefined> {
  const parent = await gitRun(cwd, ['rev-parse', '--verify', '--quiet', `${sha}^`]);
  const out = await gitRun(cwd, ['show', '--name-status', '-z', '--format=', sha]);
  if (out === undefined) return undefined;
  return { parent: parent?.trim() || undefined, files: parseNameStatusZ(out) };
}

/** Is `p` inside the directory `dir`? */
export function contains(dir: string, p: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The repository's shared git directory (the main checkout's .git), absolute. */
async function commonDir(cwd: string): Promise<string | undefined> {
  const out = await gitRun(cwd, ['rev-parse', '--git-common-dir']);
  const dir = out?.trim();
  if (!dir) return undefined;
  return path.isAbsolute(dir) ? dir : path.resolve(cwd, dir);
}

/**
 * When each worktree of the repository was created (ms since the epoch), from git's own metadata:
 * git writes the worktree's .git file when the worktree is created and never touches it again.
 */
export async function worktreeCreatedAt(cwd: string): Promise<Map<string, number>> {
  const created = new Map<string, number>();
  const common = await commonDir(cwd);
  if (!common) return created;
  let names: string[] = [];
  try {
    names = fs.readdirSync(path.join(common, 'worktrees'));
  } catch {
    return created; // no linked worktrees
  }
  for (const name of names) {
    const gitdir = path.join(common, 'worktrees', name, 'gitdir');
    try {
      // The file points at the worktree's .git file: its directory is the worktree.
      const worktree = path.dirname(fs.readFileSync(gitdir, 'utf8').trim());
      created.set(path.resolve(worktree), fs.statSync(gitdir).mtimeMs);
    } catch {
      // not a worktree we can read
    }
  }
  return created;
}

/**
 * The ways a worktree's path can appear in a program's output: absolute, shortened to `~`, or
 * relative to the repository (for the worktrees that live inside it).
 */
function candidates(w: Worktree, home: string, repo?: string): string[] {
  const out = new Set<string>();
  const abs = w.path;
  if (abs.length > 1) out.add(abs);
  if (home && abs.startsWith(home + path.sep)) out.add('~' + abs.slice(home.length));
  if (repo) {
    const rel = path.relative(repo, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) out.add(rel);
  }
  return [...out].filter((c) => c.length > 3 && c.includes('/'));
}

/**
 * The worktree an agent is working in, as its own output says: Codex shows it in its status bar
 * ("~/.codex/worktrees/8d95/stock-trader"), other agents mention the path when they read or edit a
 * file in it. The last mention wins - the status bar is the last line of the screen.
 */
export function worktreeIn(text: string, worktrees: Worktree[], home: string): Worktree | undefined {
  const repo = worktrees.find((w) => w.main)?.path;
  let best: { w: Worktree; at: number; len: number } | undefined;
  for (const w of worktrees) {
    if (w.main) continue; // the main checkout is always offered anyway
    for (const c of candidates(w, home, repo)) {
      const at = text.lastIndexOf(c);
      if (at < 0) continue;
      if (!best || at > best.at || (at === best.at && c.length > best.len)) best = { w, at, len: c.length };
    }
  }
  return best?.w;
}

/** What the review may offer: the checkouts of the current session, or just the agent's own. */
export interface TargetScope {
  /** The directories of the current Herdr session (its worktree spaces and where its panes run). */
  sessionPaths?: string[];
  /** When the session started: the worktrees created since then belong to it. */
  sessionStart?: number;
  /** The worktree this agent works in (from its own output): only it is offered. */
  agentWorktree?: string;
}

/**
 * The checkouts of the repository that contains `cwd`: its main checkout and the worktrees that
 * belong to the current session.
 *
 * `scope.sessionPaths` are the directories of that session (Herdr's worktree spaces and the folders
 * its panes run in): a worktree is listed when the session has it, or when one of the session's
 * panes runs inside it. `scope.sessionStart` (when the Herdr session started) adds the worktrees
 * that were created during it - the agents create those themselves, outside Herdr, so nothing else
 * knows about them. Worktrees left over from earlier sessions stay out of the list.
 *
 * `scope.agentWorktree` narrows everything down to the one worktree the agent works in: when you ask
 * about an agent, you want that agent's worktree, not the other agents'.
 *
 * Undefined when `cwd` isn't in a repository (or git can't be run here).
 */
export async function collectTargets(cwd: string, scope: TargetScope = {}): Promise<Target[] | undefined> {
  const list = await listWorktrees(cwd);
  if (!list?.length) return undefined;
  const base = list[0].branch; // the main checkout's branch: what the worktrees are compared against
  const session = (scope.sessionPaths ?? []).map((p) => path.resolve(p));
  const only = scope.agentWorktree ? path.resolve(scope.agentWorktree) : undefined;
  // Only the session-wide fallback needs the creation times.
  let created: Map<string, number> | undefined;
  if (!only && scope.sessionStart !== undefined) created = await worktreeCreatedAt(cwd);
  const targets: Target[] = [];
  for (const w of list) {
    const own = path.resolve(w.path);
    const wanted = only ? own === only || contains(w.path, only) : false;
    if (only) {
      if (!w.main && !wanted) continue; // the agent's worktree, and the main checkout
    } else {
      const mine = own === path.resolve(cwd) || contains(w.path, cwd);
      const inSession = session.some((p) => p === own || contains(w.path, p));
      const fresh = created ? (created.get(own) ?? 0) >= (scope.sessionStart ?? 0) : false;
      if (!w.main && !mine && !inSession && !fresh) continue; // a leftover from an earlier session
    }
    const target: Target = { path: w.path, branch: w.branch, main: w.main, current: contains(w.path, cwd) };
    if (!w.main && base && w.branch && w.branch !== base) {
      target.base = base;
      target.ahead = await commitsAhead(w.path, base, w.branch);
    }
    targets.push(target);
  }
  // The main checkout first, then the session's worktrees, newest first: the one an agent just
  // created is the one you are looking for.
  const age = (t: Target) => created?.get(path.resolve(t.path)) ?? 0;
  return targets.sort((a, b) => (a.main === b.main ? age(b) - age(a) : a.main ? -1 : 1));
}
