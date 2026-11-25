import type { Message } from '@earendil-works/pi-ai';
import { Agent, type AgentEvent, type AgentTool } from '@earendil-works/pi-agent-core';
import type { ChatMessage, Part, ToolPart } from '../types';
import * as repo from '../storage/repos';
import { uid } from '../storage/db';
import { plain } from '../plain';
import { AGENT_SYSTEM_PROMPT, createBrowserTools } from '../agent/tools';
import { registry, resolveModel } from './registry';
import type { RunStartPayload, RunToolPayload } from './protocol';
import { emit } from './bus';
import { fitBudget } from './budget';
import { classify, errorMessageOf, isRetryable, toUsage } from './errors';
import { toApiMessages } from './history';
import { base64ToBlob, toolResultImage, toolResultText } from './media';
import { maybeGenerateTitle, sleep } from './title';

/** One `run.start` → one assistant message, persisted as it streams. */

interface ActiveRun {
  aborted: boolean;
  conversationId: string;
  messageId: string;
  /** Bound once the agent exists. Aborts that arrive earlier are remembered via `aborted`. */
  abortAgent: (() => void) | null;
}

const activeRuns = new Map<string, ActiveRun>();

function appendPart(parts: Part[], part: Part): void {
  parts.push(part);
}

function appendDelta(parts: Part[], channel: 'text' | 'thinking', delta: string): void {
  const last = parts[parts.length - 1];
  if (last && last.type === channel) {
    parts[parts.length - 1] = { type: channel, text: last.text + delta };
    return;
  }
  appendPart(parts, { type: channel, text: delta });
}

/** Text the user actually saw as the answer, used for the conversation preview. */
function finalTextOf(parts: Part[]): string {
  const joinText = (slice: Part[]) =>
    slice
      .filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text')
      .map((part) => part.text)
      .join(' ');
  let lastTool = -1;
  for (let index = 0; index < parts.length; index += 1) {
    if (parts[index]?.type === 'tool') lastTool = index;
  }
  // Narration around tool calls is the model's scratchpad, not the answer.
  return joinText(parts.slice(lastTool + 1)) || joinText(parts);
}

export async function startRun(payload: RunStartPayload): Promise<void> {
  try {
    await executeRun(payload);
  } catch (error) {
    await failBeforeFinish(payload, error);
  }
}

/** One run per conversation: two streams would overwrite the same activeLeafId. */
function runInConversation(conversationId: string): ActiveRun | undefined {
  for (const active of activeRuns.values()) {
    if (active.conversationId === conversationId) return active;
  }
  return undefined;
}

/**
 * Setup can fail before the streaming `try` is reached (IDB, unknown model).
 * Without this the panel never hears anything and sits on the 12s timeout.
 */
async function failBeforeFinish(payload: RunStartPayload, error: unknown): Promise<void> {
  const message = errorMessageOf(error);
  const code = classify(message);
  const run = activeRuns.get(payload.runId);
  activeRuns.delete(payload.runId);

  let hadMessage = false;
  try {
    if (run?.messageId) {
      const stored = await repo.getMessage(run.messageId);
      if (stored) {
        hadMessage = true;
        await repo.putMessage({
          ...stored,
          status: 'error',
          durationMs: Date.now() - stored.createdAt,
          error: { code, message, retryable: isRetryable(code) },
        });
      }
    }
    await repo.finishRun(payload.runId, 'error');
  } catch {
    // Persisting the failure is best effort; announcing it is not.
  }

  if (hadMessage) {
    emit('run.done', {
      runId: payload.runId,
      status: 'error',
      error: { code, message },
    });
  } else {
    emit('run.error', { runId: payload.runId, code, message });
  }
}

async function executeRun(payload: RunStartPayload): Promise<void> {
  if (runInConversation(payload.conversationId)) {
    emit('run.error', {
      runId: payload.runId,
      code: 'busy',
      message: 'Another reply is already streaming in this conversation.',
    });
    return;
  }

  const conversation = await repo.getConversation(payload.conversationId);
  if (!conversation) {
    emit('run.error', { runId: payload.runId, code: 'not_found', message: 'Conversation not found' });
    return;
  }

  const assistant: ChatMessage = {
    id: uid(),
    conversationId: payload.conversationId,
    parentId: payload.parentId,
    role: 'assistant',
    parts: [],
    status: 'streaming',
    modelId: payload.modelId,
    providerId: payload.config.id,
    runId: payload.runId,
    createdAt: Date.now(),
  };

  const run: ActiveRun = {
    aborted: false,
    conversationId: payload.conversationId,
    messageId: assistant.id,
    abortAgent: null,
  };
  activeRuns.set(payload.runId, run);

  await repo.putMessage(assistant);
  await repo.startRun({
    id: payload.runId,
    conversationId: payload.conversationId,
    messageId: assistant.id,
    status: 'running',
    startedAt: assistant.createdAt,
  });
  await repo.patchConversation(conversation.id, {
    activeLeafId: assistant.id,
    updatedAt: assistant.createdAt,
    messageCount: conversation.messageCount + 1,
  });
  emit('run.started', {
    runId: payload.runId,
    conversationId: conversation.id,
    messageId: assistant.id,
  });

  const parts: Part[] = [];
  let errorText: string | null = null;
  let usageInput = 0;
  let usageOutput = 0;
  let usageCost = 0;
  let lastFlush = 0;

  const flush = async () => {
    lastFlush = Date.now();
    await repo.putMessage({ ...assistant, parts: plain(parts) });
  };

  try {
    const model = await resolveModel(payload.config, payload.modelId);
    const branch = await repo.pathTo(payload.conversationId, payload.parentId);

    const tools: AgentTool<any>[] = payload.browserControl ? createBrowserTools() : [];
    const systemPrompt = payload.browserControl
      ? `${payload.systemPrompt}\n\n${AGENT_SYSTEM_PROMPT}`
      : payload.systemPrompt;

    // Budget against the prompt that is actually sent, AGENT_SYSTEM_PROMPT included.
    const history = fitBudget(
      await toApiMessages(branch, model),
      { maxTokens: payload.params.maxTokens, systemPromptChars: systemPrompt.length },
      model,
    );

    const agent = new Agent({
      initialState: {
        systemPrompt,
        model,
        thinkingLevel:
          payload.params.thinking && payload.params.thinking !== 'off' ? payload.params.thinking : 'off',
        tools,
        messages: history,
      },
      convertToLlm: (messages) => messages as Message[],
      streamFn: (streamModel, context, options) =>
        registry().streamSimple(streamModel, context, {
          ...options,
          apiKey: payload.config.apiKey,
          ...(payload.config.headers ? { headers: payload.config.headers } : {}),
          ...(payload.params.temperature !== undefined ? { temperature: payload.params.temperature } : {}),
          ...(payload.params.maxTokens !== undefined ? { maxTokens: payload.params.maxTokens } : {}),
        }),
    });

    run.abortAgent = () => agent.abort();

    agent.subscribe(async (event: AgentEvent) => {
      switch (event.type) {
        case 'message_update': {
          const update = event.assistantMessageEvent;
          if (update.type === 'text_delta') {
            appendDelta(parts, 'text', update.delta);
            emit('run.delta', { runId: payload.runId, channel: 'text', delta: update.delta });
          } else if (update.type === 'thinking_delta') {
            appendDelta(parts, 'thinking', update.delta);
            emit('run.delta', { runId: payload.runId, channel: 'thinking', delta: update.delta });
          }
          const now = Date.now();
          if (now - lastFlush > 150) await flush();
          break;
        }
        case 'message_end': {
          if (event.message.role !== 'assistant') break;
          usageInput += event.message.usage.input;
          usageOutput += event.message.usage.output;
          usageCost += event.message.usage.cost.total;
          if (event.message.errorMessage) errorText = event.message.errorMessage;
          await flush();
          break;
        }
        case 'tool_execution_start': {
          const tool: ToolPart = {
            type: 'tool',
            callId: event.toolCallId,
            name: event.toolName,
            args: plain(event.args) as Record<string, unknown>,
            status: 'running',
          };
          appendPart(parts, tool);
          emit('run.tool', {
            runId: payload.runId,
            callId: tool.callId,
            name: tool.name,
            args: tool.args,
            status: 'running',
          } satisfies RunToolPayload);
          await flush();
          break;
        }
        case 'tool_execution_end': {
          const index = parts.findIndex((part) => part.type === 'tool' && part.callId === event.toolCallId);
          if (index < 0) break;
          const tool = parts[index] as ToolPart;
          const text = toolResultText(event.result);
          let attachmentId: string | undefined;
          let mime: string | undefined;
          const image = toolResultImage(event.result);
          if (image) {
            const blob = base64ToBlob(image.data, image.mimeType);
            attachmentId = uid();
            mime = image.mimeType;
            const extension = image.mimeType.split('/')[1] ?? 'png';
            await repo.putAttachment({
              id: attachmentId,
              conversationId: payload.conversationId,
              mime: image.mimeType,
              name: `${tool.name}.${extension}`,
              blob,
              createdAt: Date.now(),
            });
          }
          const next: ToolPart = {
            ...tool,
            status: event.isError ? 'error' : 'done',
            result: text || (event.isError ? 'Tool failed.' : 'Done.'),
            ...(attachmentId ? { attachmentId, mime } : {}),
            ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
          };
          parts[index] = next;
          emit('run.tool', {
            runId: payload.runId,
            callId: next.callId,
            name: next.name,
            args: next.args,
            status: next.status,
            result: next.result,
            ...(next.durationMs !== undefined ? { durationMs: next.durationMs } : {}),
            ...(attachmentId ? { attachmentId, mime } : {}),
          } satisfies RunToolPayload);
          await flush();
          break;
        }
        default:
          break;
      }
    });

    // `Agent.continue` registers its abort controller only once it runs, and
    // aborting before that is a no-op. Honour what arrived while we set up.
    if (!run.aborted) await agent.continue();

    if (agent.state.errorMessage && !errorText) errorText = agent.state.errorMessage;

    // A tool cannot survive the end of its run.
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      if (part?.type === 'tool' && part.status === 'running') {
        parts[index] = { ...part, status: 'error', result: 'Interrupted.' };
      }
    }
  } catch (error) {
    errorText = errorMessageOf(error);
  }

  const status = run.aborted ? 'aborted' : errorText ? 'error' : 'complete';
  const code = errorText ? classify(errorText) : undefined;
  const usage = usageInput + usageOutput > 0 ? toUsage(usageInput, usageOutput, usageCost) : undefined;

  // Finalisation must announce itself no matter what: a panel that never hears
  // `run.done` keeps the conversation labelled "Answering…" forever, and there
  // is nothing left to correct it.
  try {
    await repo.putMessage({
      ...assistant,
      parts: plain(parts),
      status,
      durationMs: Date.now() - assistant.createdAt,
      ...(usage ? { usage } : {}),
      error:
        status === 'error' && errorText
          ? { code: code ?? 'unknown', message: errorText, retryable: isRetryable(code ?? 'unknown') }
          : undefined,
    });
    await repo.finishRun(
      payload.runId,
      status === 'complete' ? 'done' : status === 'aborted' ? 'aborted' : 'error',
    );
  } catch {
    // Losing the final write is bad; staying silent about it is worse.
  } finally {
    activeRuns.delete(payload.runId);
    if (usage) {
      emit('run.usage', {
        runId: payload.runId,
        input: usage.input,
        output: usage.output,
        cost: usage.cost,
      });
    }
    emit('run.done', {
      runId: payload.runId,
      status,
      error:
        status === 'error' && errorText ? { code: code ?? 'unknown', message: errorText } : undefined,
    });
  }

  const preview = (finalTextOf(parts) || errorText || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (preview) {
    await repo.patchConversation(conversation.id, { preview, updatedAt: Date.now() });
    emit('conversation.updated', { conversationId: conversation.id, preview });
  } else {
    await repo.patchConversation(conversation.id, { updatedAt: Date.now() });
  }

  if (status === 'complete') {
    const firstUser = (await repo.pathTo(conversation.id, payload.parentId)).find(
      (message) => message.role === 'user',
    );
    if (firstUser) {
      const firstUserText = firstUser.parts
        .filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text')
        .map((part) => part.text)
        .join('\n\n');
      // Let the title request settle in the background; never block the stream lifecycle.
      void sleep(0).then(() => maybeGenerateTitle(conversation, payload, firstUserText));
    }
  }
}

export function abortRun(runId: string): void {
  const run = activeRuns.get(runId);
  if (!run) return;
  run.aborted = true;
  run.abortAgent?.();
}
