// "Review changes" for a space/agent: pick a checkout to review - the space's own directory or any of
// the repository's git worktrees - and see its changes: the uncommitted ones (HEAD ↔ working tree) and,
// for a worktree, the commits its branch adds on top of the base branch, so a branch can be read
// before it is merged. Uses VS Code's built-in git extension for the diffs.
import * as vscode from 'vscode';
import * as path from 'path';
import {
  changedFiles,
  collectTargets,
  commitFiles,
  commitsBetween,
  mergeBase,
  type FileChange,
  type Target,
  type TargetScope,
} from './worktrees';

// Subset of the vscode.git API (extensions/git/src/api/git.d.ts) we rely on.
const enum Status {
  INDEX_ADDED = 1,
  INDEX_DELETED = 2,
  DELETED = 6,
  UNTRACKED = 7,
}
interface Change {
  uri: vscode.Uri;
  status: number;
}
interface Repository {
  rootUri: vscode.Uri;
  state: { indexChanges: Change[]; workingTreeChanges: Change[]; untrackedChanges?: Change[] };
  status(): Promise<void>;
}
interface GitAPI {
  getRepository(uri: vscode.Uri): Repository | null;
  openRepository?(uri: vscode.Uri): Promise<Repository | null>;
  toGitUri(uri: vscode.Uri, ref: string): vscode.Uri;
}

async function gitApi(): Promise<GitAPI | undefined> {
  const ext = vscode.extensions.getExtension<any>('vscode.git');
  if (!ext) return;
  const exports = ext.isActive ? ext.exports : await ext.activate();
  return exports?.getAPI?.(1);
}

const LETTER: Record<number, string> = { 0: 'M', 1: 'A', 2: 'D', 3: 'R', 5: 'M', 6: 'D', 7: 'U' };

/** What a worktree's branch adds on top of the base branch. */
interface BranchDiff {
  base: string;
  branch: string;
  /** The commit both share: the diff shows the branch's own work. */
  mergeBase: string;
  files: FileChange[];
  commits: { sha: string; subject: string }[];
}

/** Ask which checkout to review. */
async function pickTarget(targets: Target[]): Promise<Target | undefined> {
  const items = targets.map((t) => ({
    label: `${t.main ? '$(repo)' : '$(repo-forked)'} ${t.branch ?? path.basename(t.path)}`,
    description: t.path,
    detail: t.current
      ? t.main
        ? 'This space (the main checkout)'
        : 'This space (a worktree)'
      : t.main
        ? 'The main checkout'
        : t.ahead !== undefined
          ? `${t.ahead} commit${t.ahead === 1 ? '' : 's'} ahead of ${t.base}`
          : 'Worktree',
    target: t,
  }));
  const pick = await vscode.window.showQuickPick(items, {
    title: 'Review changes in…',
    placeHolder: 'The main checkout or one of the repository’s worktrees',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  return pick?.target;
}

/** The git extension's repository for a directory (opening it when it isn't known yet). */
async function repoFor(git: GitAPI, dir: string): Promise<Repository | undefined> {
  const uri = vscode.Uri.file(dir);
  const known = git.getRepository(uri);
  if (known) return known;
  return (await git.openRepository?.(uri)) ?? undefined;
}

/** The uncommitted changes of a checkout (staged, modified and untracked). */
async function uncommittedChanges(repo: Repository): Promise<Change[]> {
  await repo.status();
  const seen = new Set<string>();
  return [...repo.state.indexChanges, ...repo.state.workingTreeChanges, ...(repo.state.untrackedChanges ?? [])].filter(
    (c) => !seen.has(c.uri.fsPath) && seen.add(c.uri.fsPath),
  );
}

/** What a worktree's branch adds on top of the base branch. */
async function branchDiff(target: Target): Promise<BranchDiff | undefined> {
  if (!target.base || !target.branch) return undefined;
  const mb = await mergeBase(target.path, target.base, target.branch);
  if (!mb) return undefined;
  const [files, commits] = await Promise.all([
    changedFiles(target.path, mb, target.branch),
    commitsBetween(target.path, mb, target.branch),
  ]);
  if (!files) return undefined;
  return { base: target.base, branch: target.branch, mergeBase: mb, files, commits: commits ?? [] };
}

async function openChange(git: GitAPI, c: Change, preview: boolean) {
  const name = path.basename(c.uri.fsPath);
  if (c.status === Status.UNTRACKED || c.status === Status.INDEX_ADDED) {
    await vscode.commands.executeCommand('vscode.open', c.uri, { preview });
  } else if (c.status === Status.DELETED || c.status === Status.INDEX_DELETED) {
    await vscode.commands.executeCommand('vscode.open', git.toGitUri(c.uri, 'HEAD'), { preview });
  } else {
    await vscode.commands.executeCommand(
      'vscode.diff',
      git.toGitUri(c.uri, 'HEAD'),
      c.uri,
      `${name} (HEAD ↔ agent)`,
      { preview },
    );
  }
}

/**
 * Open the diff of a file between two revisions of a checkout: the file as it is on `fromRef` and as it
 * is on `toRef`. A file that only exists on one side is opened on that side.
 */
async function openBranchFile(
  git: GitAPI,
  target: Target,
  file: FileChange,
  fromRef: string,
  toRef: string,
  fromLabel: string,
  toLabel: string,
  preview: boolean,
) {
  const dir = target.path;
  const name = path.basename(file.path);
  const left = vscode.Uri.file(path.join(dir, file.oldPath ?? file.path));
  const right = vscode.Uri.file(path.join(dir, file.path));
  if (file.status === 'A') {
    await vscode.commands.executeCommand('vscode.open', git.toGitUri(right, toRef), { preview });
  } else if (file.status === 'D') {
    await vscode.commands.executeCommand('vscode.open', git.toGitUri(left, fromRef), { preview });
  } else {
    await vscode.commands.executeCommand(
      'vscode.diff',
      git.toGitUri(left, fromRef),
      git.toGitUri(right, toRef),
      `${name} (${fromLabel} ↔ ${toLabel})`,
      { preview },
    );
  }
}

/** The diff of one commit: its parent and the commit itself. */
async function openCommit(git: GitAPI, target: Target, sha: string, preview: boolean) {
  const info = await commitFiles(target.path, sha);
  if (!info?.files.length) return;
  const fromRef = info.parent ?? '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; // the empty tree
  for (const file of info.files) {
    // A commit that touches one file opens as a preview; more than one gets its own tabs.
    await openBranchFile(git, target, file, fromRef, sha, 'parent', sha.slice(0, 7), preview && info.files.length === 1);
  }
}

/**
 * Review the changes of a checkout. The scope says which checkouts may be offered: the session's,
 * or - when you ask about an agent - just the worktree that agent works in (see `collectTargets`).
 */
export async function reviewChanges(cwd: string | undefined, label: string, scope: TargetScope = {}) {
  if (!cwd) {
    vscode.window.showWarningMessage(`Herdr: no working directory known for ${label}.`);
    return;
  }
  const git = await gitApi();
  if (!git) {
    vscode.window.showErrorMessage('Herdr: the built-in Git extension is disabled.');
    return;
  }

  const targets = await collectTargets(cwd, scope);
  let target: Target;
  if (!targets?.length) {
    // Not a repository (or git can't be run here): say so, like before.
    const repo = await repoFor(git, cwd);
    if (!repo) {
      vscode.window.showInformationMessage(`Herdr: ${cwd} is not inside a git repository.`);
      return;
    }
    target = { path: repo.rootUri.fsPath, main: true, current: true };
  } else if (targets.length === 1) {
    target = targets[0];
  } else {
    const picked = await pickTarget(targets);
    if (!picked) return;
    target = picked;
  }

  const repo = await repoFor(git, target.path);
  const uncommitted = repo ? await uncommittedChanges(repo) : [];
  const diff = await branchDiff(target);

  if (!uncommitted.length && !diff?.files.length) {
    vscode.window.showInformationMessage(`Herdr: no changes in ${target.path}.`);
    return;
  }

  type Item = vscode.QuickPickItem & {
    change?: Change;
    file?: FileChange;
    commit?: { sha: string; subject: string };
    action?: 'all-uncommitted' | 'all-branch' | 'scm';
  };
  const items: Item[] = [];
  if (uncommitted.length) {
    if (uncommitted.length <= 20) {
      items.push({
        label: `$(diff-multiple) Open all ${uncommitted.length} uncommitted diffs`,
        action: 'all-uncommitted',
      });
    }
  }
  if (diff?.files.length) {
    if (diff.files.length <= 20) {
      items.push({
        label: `$(diff-multiple) Open all ${diff.files.length} diffs (${diff.branch} ↔ ${diff.base})`,
        action: 'all-branch',
      });
    }
  }
  items.push({ label: '$(source-control) Open Source Control view', action: 'scm' });

  if (uncommitted.length) {
    items.push({
      label: `Uncommitted in ${target.branch ?? path.basename(target.path)} (working tree ↔ HEAD)`,
      kind: vscode.QuickPickItemKind.Separator,
    });
    for (const c of uncommitted) {
      items.push({
        label: path.relative(repo!.rootUri.fsPath, c.uri.fsPath),
        description: LETTER[c.status] ?? '•',
        change: c,
      });
    }
  }

  if (diff && (diff.commits.length || diff.files.length)) {
    items.push({
      label: `On ${diff.branch} (${diff.commits.length} commit${diff.commits.length === 1 ? '' : 's'} ahead of ${diff.base})`,
      kind: vscode.QuickPickItemKind.Separator,
    });
    for (const c of diff.commits) {
      items.push({ label: c.sha.slice(0, 7), description: c.subject, commit: c });
    }
    if (diff.files.length) {
      items.push({
        label: `Files changed on ${diff.branch} vs ${diff.base}`,
        kind: vscode.QuickPickItemKind.Separator,
      });
      for (const f of diff.files) {
        items.push({ label: f.path, description: f.status, file: f });
      }
    }
  }

  const pick = await vscode.window.showQuickPick(items, {
    title: `Changes in ${target.branch ?? path.basename(target.path)} — ${target.path}`,
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!pick) return;
  if (pick.action === 'scm') return vscode.commands.executeCommand('workbench.view.scm');
  if (pick.action === 'all-uncommitted') {
    for (const c of uncommitted) await openChange(git, c, false);
    return;
  }
  if (pick.action === 'all-branch' && diff) {
    for (const f of diff.files) {
      await openBranchFile(git, target, f, diff.mergeBase, diff.branch, diff.base, diff.branch, false);
    }
    return;
  }
  if (pick.change) return openChange(git, pick.change, true);
  if (pick.file && diff) {
    return openBranchFile(git, target, pick.file, diff.mergeBase, diff.branch, diff.base, diff.branch, true);
  }
  if (pick.commit) return openCommit(git, target, pick.commit.sha, true);
}
