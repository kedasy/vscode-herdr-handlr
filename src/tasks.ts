import * as vscode from 'vscode';
import { Task, TasksClient } from './tasksClient';
import { ensureTasksBinary } from './tasksInstall';

const VIEW = 'herdr.tasks';
const DETAILS_SCHEME = 'herdr-task';
const STATES = new Map([
  ['todo', 'Backlog'], ['doing', 'In Progress'], ['review', 'In Review'],
  ['done', 'Done'], ['cancelled', 'Cancelled'],
]);

type Group = { status: string; tasks: Task[]; project: string };
type Entry = { task: Task; project: string };
type Node = Group | Entry;

export function registerTasks(ctx: vscode.ExtensionContext, projectPath: () => string | undefined): () => void {
  const changed = new vscode.EventEmitter<void>();
  const detailsChanged = new vscode.EventEmitter<vscode.Uri>();
  const config = () => vscode.workspace.getConfiguration('herdr');
  const enabled = () => config().get<boolean>('tasksEnabled', false);
  const allowed = () => enabled() && vscode.workspace.isTrusted;
  let binary: Promise<string> | undefined;
  const prepare = () => binary ??= ensureTasksBinary(
    vscode.Uri.joinPath(ctx.globalStorageUri, 'tasks').fsPath,
    config().get<string>('tasksBinaryPath')?.trim(),
  );
  const client = async (project: string) => {
    if (!allowed()) throw new Error('Enable Tasks in a trusted workspace.');
    const executable = await prepare();
    if (!allowed()) throw new Error('Enable Tasks in a trusted workspace.');
    return new TasksClient(executable, project);
  };
  const refresh = () => {
    if (allowed()) void prepare().catch(() => { /* The view shows the error. */ });
    changed.fire();
  };
  const detailUri = ({ project, task }: Entry) => vscode.Uri.from({
    scheme: DETAILS_SCHEME, path: '/Task ' + task.seq + '.txt',
    query: JSON.stringify({ project, id: task.id }),
  });
  const view = vscode.window.createTreeView<Node>(VIEW, {
    treeDataProvider: {
      onDidChangeTreeData: changed.event,
      async getChildren(node) {
        if (!enabled()) return [];
        if (node) return 'tasks' in node ? node.tasks.map(task => ({ task, project: node.project })) : [];
        const project = projectPath();
        if (!project) {
          view.description = undefined;
          view.message = 'Select a Space or open a repository folder to see its tasks.';
          return [];
        }
        view.description = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(project))?.name;
        if (!vscode.workspace.isTrusted) {
          view.message = 'Trust this workspace to connect to htask.';
          return [];
        }
        try {
          view.message = 'Loading tasks…';
          const tasks = await (await client(project)).list();
          if (!allowed() || project !== projectPath()) return [];
          view.message = tasks.length ? undefined : 'No tasks for this repository.';
          const statuses = new Set([...STATES.keys(), ...tasks.map(task => task.status)]);
          return [...statuses].map(status => ({
            status, project, tasks: tasks.filter(task => task.status === status),
          })).filter(group => group.tasks.length);
        } catch (error) {
          if (allowed() && project === projectPath()) view.message = error instanceof Error ? error.message : String(error);
          return [];
        }
      },
      getTreeItem(node) {
        if ('tasks' in node) {
          const item = new vscode.TreeItem(STATES.get(node.status) ?? node.status, vscode.TreeItemCollapsibleState.Expanded);
          item.id = node.project + ':' + node.status;
          item.description = String(node.tasks.length);
          return item;
        }
        const { task } = node;
        const item = new vscode.TreeItem('#' + task.seq + ' ' + task.title);
        item.id = task.id;
        item.description = task.blocked ? 'Blocked' : undefined;
        item.contextValue = task.status === 'review' ? 'herdrTaskReview' : 'herdrTask';
        item.command = { command: 'herdr.tasks.open', title: 'Open Task', arguments: [node] };
        return item;
      },
    },
  });
  const showError = (error: unknown) => vscode.window.showErrorMessage(
    'Herdr Tasks: ' + (error instanceof Error ? error.message : String(error)),
  );
  const command = (name: string, action: (entry?: Entry) => Promise<void>) =>
    vscode.commands.registerCommand('herdr.tasks.' + name, async (entry?: Entry) => {
      if (!allowed()) return;
      try { await action(entry); } catch (error) { void showError(error); }
    });
  const review = async (entry: Entry | undefined, sendBack: boolean) => {
    if (!entry || entry.project !== projectPath() || entry.task.status !== 'review') return;
    const taskLabel = '#' + entry.task.seq + ' ' + entry.task.title;
    let feedback: string | undefined;
    if (sendBack) {
      feedback = (await vscode.window.showInputBox({
        title: 'Send back ' + taskLabel, prompt: 'What needs to change?',
        validateInput: value => value.trim() ? undefined : 'Enter feedback.',
      }))?.trim();
      if (!feedback) return;
    } else if (await vscode.window.showInformationMessage('Approve ' + taskLabel + '?', { modal: true }, 'Approve') !== 'Approve') {
      return;
    }
    if (entry.project !== projectPath()) return;
    try {
      await (await client(entry.project)).review(entry.task, feedback);
    } finally {
      changed.fire();
      detailsChanged.fire(detailUri(entry));
    }
  };
  ctx.subscriptions.push(
    view, changed, detailsChanged,
    view.onDidChangeVisibility(({ visible }) => { if (visible) changed.fire(); }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => changed.fire()),
    vscode.workspace.onDidGrantWorkspaceTrust(refresh),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('herdr.tasksBinaryPath') || event.affectsConfiguration('herdr.tasksEnabled')) {
        binary = undefined;
        refresh();
      }
    }),
    vscode.workspace.registerTextDocumentContentProvider(DETAILS_SCHEME, {
      onDidChange: detailsChanged.event,
      async provideTextDocumentContent(uri) {
        if (!allowed()) return '';
        const { project, id } = JSON.parse(uri.query) as { project: string; id: string };
        const task = await (await client(project)).get(id);
        return [
          '#' + task.seq + ' ' + task.title,
          'Status: ' + (STATES.get(task.status) ?? task.status) + (task.blocked ? ' (blocked)' : ''),
          task.description,
          task.validation?.length ? 'Validation\n' + task.validation.map(criterion => criterion.text).join('\n') : undefined,
          task.report ? 'Report\n' + task.report : undefined,
          task.evidence?.length ? 'Evidence\n' + task.evidence.join('\n') : undefined,
          task.feedback ? 'Feedback\n' + task.feedback : undefined,
        ].filter(Boolean).join('\n\n');
      },
    }),
    command('refresh', async () => {
      if (binary) await binary.catch(() => { binary = undefined; });
      refresh();
    }),
    command('open', async entry => {
      if (entry && entry.project === projectPath()) await vscode.window.showTextDocument(detailUri(entry), { preview: true });
    }),
    command('create', async () => {
      const project = projectPath();
      if (!project) throw new Error('Open a repository folder first.');
      const title = (await vscode.window.showInputBox({
        title: 'New Herdr Task', prompt: 'Task title for ' + project,
        validateInput: value => value.trim() ? undefined : 'Enter a title.',
      }))?.trim();
      if (!title) return;
      const description = await vscode.window.showInputBox({ title, prompt: 'Description (optional)' });
      if (description === undefined) return;
      const validation = await vscode.window.showInputBox({ title, prompt: 'Validation command and expected result (optional)' });
      if (validation === undefined || project !== projectPath()) return;
      await (await client(project)).create(title, description.trim(), validation.trim());
      changed.fire();
    }),
    command('approve', async entry => review(entry, false)),
    command('sendBack', async entry => review(entry, true)),
  );
  refresh();
  return () => changed.fire();
}
