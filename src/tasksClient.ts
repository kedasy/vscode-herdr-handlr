import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export type Task = {
  id: string;
  seq: number;
  title: string;
  status: string;
  blocked: boolean;
  updated_at: number;
  description?: string;
  validation?: { text: string; required: boolean }[];
  report?: string;
  evidence?: string[];
  feedback?: string;
};

export class TasksClient {
  constructor(private readonly binary: string, private readonly project: string) {}

  private async run<T>(verb: string, args: string[] = []): Promise<T> {
    const command = ['--json', '--project', this.project, '--as', 'plugin:herdr-handlr', verb, ...args];
    const { stdout } = await exec(this.binary, command, { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 })
      .catch((error: NodeJS.ErrnoException & { stdout?: string }) => {
        if (error.code === 'ENOENT') {
          throw new Error('htask was not found. Set Herdr: Tasks Binary Path to the installed executable.');
        }
        let message: string | undefined;
        try { message = JSON.parse(error.stdout ?? '').error?.message; } catch { /* CLI did not return JSON. */ }
        throw new Error(message ?? 'htask ' + verb + ' failed.');
      });
    return JSON.parse(stdout) as T;
  }

  async list(): Promise<Task[]> {
    const result = await this.run<{ tasks: Task[] }>('list');
    return result.tasks;
  }

  async get(id: string): Promise<Task> {
    return (await this.run<{ task: Task }>('get', ['--', id])).task;
  }

  async create(title: string, description: string, validation: string): Promise<void> {
    const args = ['--description=' + description];
    if (validation) args.push('--validation=' + validation);
    await this.run('create', [...args, '--', title]);
  }

  async review(task: Task, feedback?: string): Promise<void> {
    const args = ['--base-updated-at=' + task.updated_at];
    if (feedback !== undefined) args.push('--feedback=' + feedback);
    await this.run(feedback === undefined ? 'approve' : 'reject', [...args, '--', task.id]);
  }
}
