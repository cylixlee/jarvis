import { uid } from '../storage/db';
import { ENGINE_CHANNEL, PROTOCOL_VERSION, type Envelope } from './protocol';

/** The BroadcastChannel the panel talks to. Offscreen has no other transport. */

let channel: BroadcastChannel | null = null;

export function bus(): BroadcastChannel {
  channel ??= new BroadcastChannel(ENGINE_CHANNEL);
  return channel;
}

export function emit(type: string, payload: unknown): void {
  bus().postMessage({
    v: PROTOCOL_VERSION,
    id: uid(),
    kind: 'evt',
    type,
    payload,
  } satisfies Envelope);
}

export function reply(replyTo: string, payload: unknown): void {
  bus().postMessage({
    v: PROTOCOL_VERSION,
    id: uid(),
    replyTo,
    kind: 'ack',
    type: 'ack',
    payload,
  } satisfies Envelope);
}
