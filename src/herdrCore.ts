import * as os from 'os';
import { existsSync } from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { HerdrClient, HerdrConnection, HerdrError } from './herdrClient';
import { ALL_AGENT_KINDS, commandPath, isCommandAgent } from './herdrActions';
import { toolDirs } from './tools';
import type { AgentInfo, AgentStatus, PaneInfo, SessionSnapshotResult, TabInfo, WorkspaceInfo } from './herdrTypes';
import type { ServerStatus, StartResult } from './connection';
import { serverEnv } from './connection';

export const CORE_PROTOCOL = 1;

export function resolveCoreSocket(override?: string, env = process.env): string {
  if (override?.startsWith('~/')) return path.join(os.homedir(), override.slice(2));
  const socket = override || env.HC_SOCKET;
  if (socket) return socket;
  const session = env.HC_SESSION || 'default';
  if (process.platform === 'win32') {
    // Core uses a per-user named pipe on Windows; XDG state paths only describe Unix sockets.
    const user = (env.USERNAME ?? '').replace(/[^a-zA-Z0-9]/g, '');
    return `\\\\.\\pipe\\herdr-core-${user}-${session}.sock`;
  }
  const base = path.join(env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'herdr-core');
  const userRuntime = process.getuid && `/run/user/${process.getuid()}`;
  const runtime = env.XDG_RUNTIME_DIR || (userRuntime && existsSync(userRuntime) ? userRuntime : undefined);
  return runtime ? path.join(runtime, 'herdr-core', `${session}.sock`) : path.join(base, session, `${session}.sock`);
}

interface CoreHello {
  generation: number;
  version: string;
}

interface CoreTerminal {
  address: string;
  argv: string[];
  cwd: string;
  labels: Record<string, string>;
  state: string;
  pid?: number | null;
  title?: string;
  name?: string | null;
  foreground?: { argv: string[]; cwd: string; name: string; pid: number } | null;
  status?: { app?: string; msg?: string; title?: string; state: string } | null;
  status_ms?: number | null;
  turn?: number;
}

const TAB_LABEL = 'handlr.tab';
const SPACE_LABEL = 'handlr.space';
const AGENT_KIND = 'handlr.agent';

function agentStatus(state?: string, turn = 0): AgentStatus {
  switch (state) {
    // Core's `idle` is the program's current state. A positive turn count means it has
    // finished at least one working turn, which is Herdr Handlr's completed state.
    case 'idle': return turn > 0 ? 'done' : 'idle';
    case 'working':
    case 'done':
    case 'blocked': return state;
    case 'error': return 'blocked';
    default: return 'unknown';
  }
}

/**
 * The agent kind of a terminal: the label Handlr set when it started it, Core's own detection, or
 * the name of the program it runs. The last one matters for agents Core doesn't know (MiniMax Code
 * runs as `mcode`), so a session stays an agent even when Core stops reporting its status.
 */
function terminalKind(t: CoreTerminal): string | undefined {
  if (t.labels[AGENT_KIND]) return t.labels[AGENT_KIND];
  if (t.status?.app) return t.status.app;
  const last = t.argv?.[t.argv.length - 1];
  const candidates = [t.foreground?.argv?.[0], t.argv?.[0], last?.startsWith('-') ? undefined : last];
  for (const c of candidates) {
    const name = path.basename(c ?? '');
    if (name && Object.hasOwn(ALL_AGENT_KINDS, name)) return name;
  }
  return undefined;
}

function describeTerminal(t: CoreTerminal) {
  const id = t.address;
  const kind = terminalKind(t);
  const status = agentStatus(t.status?.state, t.turn);
  const label = t.labels[TAB_LABEL] || t.name || t.status?.title || t.title || id;
  const pane: PaneInfo = {
    pane_id: id, tab_id: id, terminal_id: id, workspace_id: t.cwd,
    cwd: t.cwd, focused: false, label, agent: kind, agent_status: status,
    revision: 0, terminal_title: t.title, title: t.status?.title,
    tokens: t.status?.msg ? { summary: t.status.msg } : undefined,
  };
  const tab: TabInfo = {
    tab_id: id, workspace_id: t.cwd, label, number: 0, pane_count: 1,
    focused: false, agent_status: status,
  };
  const agent: AgentInfo | undefined = kind || t.status ? {
    ...pane, name: t.name, display_agent: label, state_change_seq: t.status_ms ?? undefined,
    completion_seq: t.turn,
  } : undefined;
  return { pane, tab, agent };
}

function coreSnapshot(terminals: CoreTerminal[], hello: CoreHello): SessionSnapshotResult {
  const result: SessionSnapshotResult = {
    type: 'session_snapshot',
    snapshot: {
      version: hello.version, protocol: hello.generation, workspaces: [], tabs: [], panes: [], agents: [], layouts: [],
    },
  };
  const spaces = new Map<string, WorkspaceInfo>();
  for (const t of terminals) {
    if (t.state !== 'live' || t.address.includes('/')) continue;
    const { pane, tab, agent } = describeTerminal(t);
    let space = spaces.get(t.cwd);
    if (!space) {
      space = {
        workspace_id: t.cwd, label: path.basename(t.cwd) || t.cwd, active_tab_id: tab.tab_id,
        pane_count: 0, tab_count: 0, number: spaces.size + 1, focused: false, agent_status: 'unknown',
      };
      spaces.set(t.cwd, space);
    }
    if (t.labels[SPACE_LABEL]) space.label = t.labels[SPACE_LABEL];
    space.pane_count++;
    space.tab_count++;
    result.snapshot.tabs.push(tab);
    result.snapshot.panes.push(pane);
    if (agent) result.snapshot.agents.push(agent);
  }
  result.snapshot.workspaces = [...spaces.values()];
  return result;
}

/** Adapt Core's flat list of local terminals to the Handlr model. */
export class HerdrCore implements HerdrConnection {
  private rpc: HerdrClient;

  constructor(socket: () => string) {
    this.rpc = new HerdrClient(socket, true);
  }

  subscribe(...args: Parameters<HerdrConnection['subscribe']>) {
    const [subscriptions, onEvent, onEnd] = args;
    return this.rpc.subscribe(subscriptions, (msg) => {
      if (msg.method === 'missed' || (msg.method === 'event' && !['foreground', 'size'].includes(msg.params?.type))) onEvent(msg);
    }, onEnd);
  }

  async status(): Promise<ServerStatus> {
    const hello = await this.rpc.request<CoreHello>('hello');
    return { running: true, compatible: hello.generation === CORE_PROTOCOL, protocol: hello.generation, version: hello.version };
  }

  async start(bin: string, socket: string, env: NodeJS.ProcessEnv): Promise<StartResult> {
    if ((await this.status().catch(() => undefined))?.running) return { ok: true, already: true };
    const error = await new Promise<string | undefined>((resolve) => {
      // The server runs the agents (it starts them as terminal programs), so it needs to find their
      // CLIs: an editor started from the Dock has a minimal PATH. The user's own PATH comes first.
      const withTools = { ...env, PATH: [env.PATH ?? '', ...toolDirs()].filter(Boolean).join(path.delimiter) };
      execFile(bin, ['server', 'start', '--json'], { env: serverEnv({ ...withTools, HC_SOCKET: socket }), timeout: 15_000 },
        (err, _out, stderr) => resolve(err ? stderr.trim() || err.message : undefined));
    });
    if (error) return { ok: false, error };
    return (await this.status().catch(() => undefined))?.running
      ? { ok: true }
      : { ok: false, error: `herdr-core did not answer at ${socket}` };
  }

  async request<T>(method: string, params: object = {}, timeoutMs?: number): Promise<T> {
    return await this.dispatch(method, params as Record<string, string | number | null | undefined>, timeoutMs) as T;
  }

  private async dispatch(method: string, p: Record<string, string | number | null | undefined>, timeout?: number): Promise<unknown> {
    const call = <T>(name: string, params?: object) => this.rpc.request<T>(name, params, timeout);
    const terminal = p.pane_id ?? p.tab_id ?? p.target;
    switch (method) {
      case 'session.snapshot': {
        const hello = await call<CoreHello>('hello');
        if (hello.generation !== CORE_PROTOCOL) throw new Error(`Unsupported herdr-core protocol ${hello.generation}`);
        const { terminals } = await call<{ terminals: CoreTerminal[] }>('terminal.list');
        return coreSnapshot(terminals, hello);
      }
      case 'workspace.create':
      case 'tab.create':
      case 'pane.split': {
        const kind = typeof p.kind === 'string' ? p.kind : undefined;
        const labels = {
          ...(p.label && { [method === 'workspace.create' ? SPACE_LABEL : TAB_LABEL]: p.label }),
          ...(kind && { [AGENT_KIND]: kind }),
        };
        // Herdr doesn't know some agents (MiniMax Code): Core starts their command as it is, so
        // the absolute path is used when the CLI isn't on the server's PATH.
        const argv = kind ? (isCommandAgent(kind) ? [commandPath(kind) ?? kind] : [kind]) : undefined;
        const t = await call<CoreTerminal>('terminal.run', {
          cwd: p.cwd ?? p.workspace_id ?? os.homedir(), labels, no_parent: true, no_notify: true,
          ...(argv && { argv }),
        });
        const { pane, tab } = describeTerminal(t);
        return { root_pane: pane, pane, tab, workspace: coreSnapshot([t], { generation: CORE_PROTOCOL, version: '' }).snapshot.workspaces[0] };
      }
      case 'pane.read': {
        // Sidebar activity reads are previews, not history requests. On an alt-screen TUI,
        // terminal.read with lines > 0 makes Core scroll the live app to stitch its history.
        // Ask for only the current screen so opening the Handlr view never scrolls a session.
        const preview = p.source === 'detection' || p.source === 'recent_unwrapped';
        return { read: await call('terminal.read', { terminal, lines: preview ? 0 : p.lines }) };
      }
      case 'pane.process_info': {
        const t = await call<CoreTerminal>('terminal.get', { terminal });
        return { process_info: {
          pane_id: terminal, shell_pid: t.pid, foreground_process_group_id: t.foreground?.pid,
          foreground_processes: t.foreground ? [t.foreground] : [],
        } };
      }
      case 'pane.rename':
      case 'tab.rename':
      case 'agent.rename':
        return call('terminal.label', { terminal, labels: { [TAB_LABEL]: p.label ?? p.name ?? '' } });
      case 'pane.close':
      case 'tab.close':
        return call('terminal.kill', { terminal });
      default:
        throw new HerdrError('unsupported', `${method} is unavailable with herdr-core`);
    }
  }
}
