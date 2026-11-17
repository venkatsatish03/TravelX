import { io, type Socket } from 'socket.io-client';
import { BASE_URL } from './env.js';

export interface Seen {
  event: string;
  payload: any;
  at: number;
}

type Pred = (payload: any) => boolean;

const always: Pred = () => true;

export class Peer {
  readonly log: Seen[] = [];

  constructor(
    readonly name: string,
    readonly socket: Socket,
  ) {
    socket.onAny((event: string, payload: unknown) => this.log.push({ event, payload, at: Date.now() }));
  }

  static connect(name: string, token: string): Promise<Peer> {
    const socket = io(BASE_URL, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(new Peer(name, socket)));
      socket.once('connect_error', (err) => reject(err));
    });
  }

  async join(tripId: unknown): Promise<{ ok: boolean; code?: string }> {
    return (await this.socket.timeout(5000).emitWithAck('trip:join', tripId)) as { ok: boolean; code?: string };
  }

  mark(): number {
    return this.log.length;
  }

  since(from: number, event: string, pred: Pred = always): Seen[] {
    return this.log.slice(from).filter((s) => s.event === event && pred(s.payload));
  }

  async waitFor(event: string, pred: Pred = always, from = 0, timeoutMs = 10000): Promise<any> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const hit = this.since(from, event, pred)[0];
      if (hit) return hit.payload;
      if (Date.now() > until) throw new Error(`${this.name} did not receive ${event} within ${timeoutMs} ms`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  close(): void {
    this.socket.disconnect();
  }
}

export function connectError(token: string | undefined): Promise<string> {
  const socket = io(BASE_URL, { auth: token === undefined ? {} : { token }, transports: ['websocket'], reconnection: false, forceNew: true });
  return new Promise((resolve) => {
    socket.once('connect', () => {
      socket.disconnect();
      resolve('connected');
    });
    socket.once('connect_error', (err) => {
      socket.disconnect();
      resolve(err.message);
    });
  });
}

export function settle(ms = 700): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
