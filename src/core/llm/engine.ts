import * as repo from '../storage/repos';
import { PROTOCOL_VERSION, type Envelope, type RunStartPayload } from './protocol';
import { listModels } from './registry';
import { bus, emit, reply } from './bus';
import { errorMessageOf } from './errors';
import { abortRun, startRun } from './run';

/** Command router for the offscreen document. The run loop lives in run.ts. */

let started = false;

async function handleModelsList(envelope: Envelope): Promise<void> {
  const payload = envelope.payload as { config: RunStartPayload['config'] };
  try {
    const models = await listModels(payload.config);
    reply(envelope.id, { models });
  } catch (error) {
    reply(envelope.id, { error: errorMessageOf(error) });
  }
}

function handleEnvelope(envelope: Envelope): void {
  if (envelope.kind !== 'cmd') return;
  switch (envelope.type) {
    case 'engine.ping':
      reply(envelope.id, { ready: true, version: PROTOCOL_VERSION });
      emit('engine.pong', { ready: true });
      break;
    case 'models.list':
      void handleModelsList(envelope);
      break;
    case 'run.start': {
      const payload = envelope.payload as RunStartPayload;
      // startRun already reports its own failures; this only catches the
      // impossible case where even that path throws.
      void startRun(payload).catch((error: unknown) => {
        emit('run.error', { runId: payload.runId, code: 'unknown', message: errorMessageOf(error) });
      });
      break;
    }
    case 'run.abort':
      abortRun((envelope.payload as { runId: string }).runId);
      break;
    default:
      break;
  }
}

export async function startEngine(): Promise<void> {
  if (started) return;
  started = true;

  bus().onmessage = (event: MessageEvent<Envelope>) => {
    const envelope = event.data;
    if (!envelope || envelope.v !== PROTOCOL_VERSION) return;
    handleEnvelope(envelope);
  };

  // Anything still marked running lost its stream when this document died.
  const interrupted = await repo.reconcileInterruptedRuns();
  for (const conversationId of interrupted) {
    emit('conversation.updated', { conversationId });
  }
}
