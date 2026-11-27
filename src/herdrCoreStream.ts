import * as net from 'net';
import type { StreamHandlers, StreamMode, TerminalStream } from './herdrStream';

// https://github.com/herdrdev/herdr-core/blob/master/schema/README.md#framed-mode
const HEADER = 9;
const MAX_PAYLOAD = 16 * 1024 * 1024;
const DATA = 0;
const CREDIT = 1;
const CLOSE = 2;
const RESIZE = 3;

const rpc = (id: number, method: string, params: object) =>
  Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }));

export class HerdrCoreStream implements TerminalStream {
  private socket: net.Socket;
  private pending = Buffer.alloc(0);
  private channel?: number;
  private framed = false;
  private closed = false;
  private firstPaint = true;
  private readyTimer: NodeJS.Timeout;
  private pendingCredit = new Map<number, number>();
  private creditFlush?: NodeJS.Immediate;

  constructor(socket: string, target: string, private size: { cols: number; rows: number },
    private handlers: StreamHandlers, private mode: StreamMode = 'control') {
    this.socket = net.createConnection(socket);
    this.readyTimer = setTimeout(() => this.close({ error: 'herdr-core attach timed out' }), 5000);
    this.socket.on('connect', () => this.socket.write(Buffer.concat([rpc(0, 'hello', { framed: true }), Buffer.from('\n')])));
    this.socket.on('data', (chunk) => {
      try {
        this.read(chunk, target);
      } catch (e) {
        this.close({ error: e instanceof Error ? e.message : String(e) });
      }
    });
    this.socket.on('error', (e) => this.close({ error: e.message }));
    this.socket.on('close', () => this.close({}));
  }

  private read(chunk: Buffer, target: string) {
    this.pending = Buffer.concat([this.pending, chunk]);
    if (!this.framed) {
      const end = this.pending.indexOf(10);
      if (end < 0) {
        if (this.pending.length > MAX_PAYLOAD) throw new Error('herdr-core hello reply exceeds the size limit');
        return;
      }
      const hello = JSON.parse(this.pending.subarray(0, end).toString());
      if (!hello.result?.framed) throw new Error(hello.error?.message ?? 'herdr-core refused framed mode');
      this.pending = this.pending.subarray(end + 1);
      this.framed = true;
      this.send(0, DATA, rpc(1, 'terminal.attach', {
        terminal: target, ...this.size, history: 0, observe: this.mode === 'observe',
      }));
    }
    while (!this.closed && this.pending.length >= HEADER) {
      const channel = this.pending.readUInt32LE(0);
      const kind = this.pending[4];
      const length = this.pending.readUInt32LE(5);
      if (length > MAX_PAYLOAD) throw new Error('herdr-core frame exceeds the size limit');
      const end = HEADER + length;
      if (this.pending.length < end) return;
      const payload = this.pending.subarray(HEADER, end);
      this.pending = this.pending.subarray(end);
      if (channel === 0 && kind === DATA) {
        const reply = JSON.parse(payload.toString());
        if (reply.id !== 1) continue;
        const attached = reply.result?.channel;
        if (!Number.isInteger(attached) || attached <= 0) throw new Error(reply.error?.message ?? 'herdr-core returned no attach channel');
        this.channel = attached;
        clearTimeout(this.readyTimer);
        if (this.mode === 'control') this.resize(this.size.cols, this.size.rows);
      } else if (channel === this.channel && kind === DATA) {
        const paint = this.handlers.onFrame(payload, this.firstPaint);
        this.firstPaint = false;
        const consume = () => this.credit(channel, length);
        if (paint && typeof (paint as PromiseLike<unknown>).then === 'function')
          Promise.resolve(paint).then(consume, (error) => this.close({ error: error instanceof Error ? error.message : String(error) }));
        else consume();
      } else if (channel === this.channel && kind === CLOSE) {
        this.close({ reason: payload.length ? JSON.parse(payload.toString()).reason : 'detached' });
      }
    }
  }

  /** Batch consumed bytes so a busy terminal doesn't generate one control write per data frame. */
  private credit(channel: number, bytes: number) {
    this.pendingCredit.set(channel, (this.pendingCredit.get(channel) ?? 0) + bytes);
    this.creditFlush ??= setImmediate(() => {
      this.creditFlush = undefined;
      const credits = this.pendingCredit;
      this.pendingCredit = new Map();
      for (const [ch, n] of credits) {
        const payload = Buffer.alloc(4);
        payload.writeUInt32LE(n);
        this.send(ch, CREDIT, payload);
      }
    });
  }

  private send(channel: number, kind: number, payload: Buffer = Buffer.alloc(0)) {
    if (this.closed || !this.socket.writable) return;
    const frame = Buffer.alloc(HEADER + payload.length);
    frame.writeUInt32LE(channel, 0);
    frame[4] = kind;
    frame.writeUInt32LE(payload.length, 5);
    payload.copy(frame, HEADER);
    this.socket.write(frame);
  }

  input(data: string | Buffer) {
    if (this.mode === 'control' && this.channel !== undefined) {
      this.send(this.channel, DATA, typeof data === 'string' ? Buffer.from(data) : data);
    }
  }

  resize(cols: number, rows: number) {
    this.size = { cols: Math.min(65535, Math.max(1, cols)), rows: Math.min(65535, Math.max(1, rows)) };
    if (this.mode !== 'control' || this.channel === undefined) return;
    const size = Buffer.alloc(4);
    size.writeUInt16LE(this.size.cols, 0);
    size.writeUInt16LE(this.size.rows, 2);
    this.send(this.channel, RESIZE, size);
  }

  release() {
    if (this.closed) return;
    if (this.channel !== undefined) this.send(this.channel, CLOSE);
    this.closed = true;
    clearTimeout(this.readyTimer);
    this.socket.end();
    this.socket.setTimeout(1000, () => this.socket.destroy());
  }

  private close(info: { reason?: string; error?: string }) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.readyTimer);
    this.socket.destroy();
    this.handlers.onClose(info);
  }
}
