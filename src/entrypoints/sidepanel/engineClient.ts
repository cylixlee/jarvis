import { browser } from 'wxt/browser';
import { ENGINE_CHANNEL, PROTOCOL_VERSION, type Envelope } from '@/core/llm/protocol';
import { plain } from '@/core/plain';
import { uid } from '@/core/storage/db';

type Handler = (envelope: Envelope) => void;

interface Pending {
  resolve: (value: unknown) => void;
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
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, timer });
      this.channel.postMessage({ v: PROTOCOL_VERSION, id, kind: 'cmd', type, payload: plain(payload) });
    });
  }

  /**
   * Throws when the engine never answers, so a caller can say "the engine is
   * not running" instead of silently posting into a channel nobody listens on.
   */
  async ensure(): Promise<void> {
    try {
      await browser.runtime.sendMessage({ type: 'engine.ensure' });
    } catch {
      // The service worker may be asleep; the message itself wakes it.
    }
    let lastError: unknown = new Error('The engine did not start');
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        const reply = await this.request<{ ready?: boolean; version?: number }>('engine.ping', {}, 800);
        // A stale offscreen document from an older build speaks another protocol
        // and will never understand us; retrying cannot fix that.
        if (reply?.version !== PROTOCOL_VERSION) {
          lastError = new Error('The engine runs a different protocol version');
          break;
        }
        return;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('The engine did not start');
  }
}

export const engineClient = new EngineClient();
