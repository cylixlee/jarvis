import { browser } from 'wxt/browser';
import { ENGINE_CHANNEL, PROTOCOL_VERSION, type Envelope } from '@/core/llm/protocol';
import { plain } from '@/core/plain';
import { uid } from '@/core/storage/db';

type Handler = (envelope: Envelope) => void;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

class EngineClient {
  private readonly channel = new BroadcastChannel(ENGINE_CHANNEL);
  private readonly handlers = new Set<Handler>();
  private readonly pending = new Map<string, Pending>();

  constructor() {
    this.channel.onmessage = (event: MessageEvent<Envelope>) => {
      const envelope = event.data;
      if (!envelope || envelope.v !== PROTOCOL_VERSION) return;
      if (envelope.kind === 'ack' && envelope.replyTo) {
        const waiting = this.pending.get(envelope.replyTo);
        if (!waiting) return;
        clearTimeout(waiting.timer);
        this.pending.delete(envelope.replyTo);
        waiting.resolve(envelope.payload);
        return;
      }
      for (const handler of this.handlers) handler(envelope);
    };
  }

  onEvent(handler: Handler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  send(type: string, payload: unknown): void {
    this.channel.postMessage({
      v: PROTOCOL_VERSION,
      id: uid(),
      kind: 'cmd',
      type,
      payload: plain(payload),
    } satisfies Envelope);
  }

  request<T>(type: string, payload: unknown, timeoutMs = 8000): Promise<T> {
    const id = uid();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Engine did not answer "${type}"`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.channel.postMessage({ v: PROTOCOL_VERSION, id, kind: 'cmd', type, payload: plain(payload) });
    });
  }

  async ensure(): Promise<void> {
    try {
      await browser.runtime.sendMessage({ type: 'engine.ensure' });
    } catch {
      // The service worker may be asleep; the message itself wakes it.
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        await this.request('engine.ping', {}, 800);
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
  }
}

export const engineClient = new EngineClient();
