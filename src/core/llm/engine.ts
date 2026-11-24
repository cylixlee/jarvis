import type {
  Api,
  AssistantMessage,
  ImageContent,
  Message,
  Model,
  TextContent,
  ToolCall,
  ToolResultMessage,
  UserMessage,
} from '@earendil-works/pi-ai';
import { Agent, type AgentEvent, type AgentTool } from '@earendil-works/pi-agent-core';
import type {
  ChatMessage,
  Conversation,
  ImagePart,
  MessageUsage,
  PagePart,
  Part,
  ToolPart,
} from '../types';
import * as repo from '../storage/repos';
import { uid } from '../storage/db';
import { plain } from '../plain';
import {
  ENGINE_CHANNEL,
  PROTOCOL_VERSION,
  pageToPrompt,
  type Envelope,
  type RunStartPayload,
  type RunToolPayload,
} from './protocol';
import { listModels, registry, resolveModel } from './registry';
import { AGENT_SYSTEM_PROMPT, createBrowserTools } from '../agent/tools';

interface ActiveRun {
  abort: () => void;
  aborted: boolean;
  conversationId: string;
  messageId: string;
}

const activeRuns = new Map<string, ActiveRun>();
let channel: BroadcastChannel | null = null;
let started = false;

const TOOL_RESULT_CHARS = 6_000;

function bus(): BroadcastChannel {
  channel ??= new BroadcastChannel(ENGINE_CHANNEL);
  return channel;
}

function emit(type: string, payload: unknown): void {
  bus().postMessage({
    v: PROTOCOL_VERSION,
    id: uid(),
    kind: 'evt',
    type,
    payload,
  } satisfies Envelope);
}

function reply(replyTo: string, payload: unknown): void {
  bus().postMessage({
    v: PROTOCOL_VERSION,
    id: uid(),
    replyTo,
    kind: 'ack',
    type: 'ack',
    payload,
  } satisfies Envelope);
}

function textOfContent(content: AssistantMessage['content']): string {
  return content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

function thinkingOfContent(content: AssistantMessage['content']): string {
  return content
    .filter((block) => block.type === 'thinking')
    .map((block) => block.thinking)
    .join('');
}

function emptyCost() {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}

function toUsage(input: number, output: number, cost: number): MessageUsage {
  return { input, output, total: input + output, cost };
}

function classify(message: string): string {
  const text = message.toLowerCase();
  if (text.includes('401') || text.includes('403') || text.includes('api key') || text.includes('unauthorized')) {
    return 'auth';
  }
  if (text.includes('429') || text.includes('rate limit')) return 'rate_limit';
  if (text.includes('context') && (text.includes('length') || text.includes('too long') || text.includes('exceed'))) {
    return 'context_overflow';
  }
  if (text.includes('fetch') || text.includes('network') || text.includes('failed to fetch')) return 'network';
  return 'unknown';
}

function isRetryable(code: string): boolean {
  return code === 'rate_limit' || code === 'network' || code === 'unknown';
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read attachment'));
    reader.readAsDataURL(blob);
  });
}

async function userToApi(message: ChatMessage): Promise<UserMessage> {
  const page = message.parts.find((part): part is PagePart => part.type === 'page');
  const text = message.parts
    .filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n');

  let content = text;
  if (page) {
    const pageBlock = pageToPrompt({
      url: page.url,
      title: page.title,
      text: page.text,
      truncated: page.truncated,
      chars: page.chars,
    });
    content = content ? `${pageBlock}\n\n${content}` : pageBlock;
  }

  const imageParts = message.parts.filter((part): part is ImagePart => part.type === 'image');
  const images: ImageContent[] = [];
  for (const image of imageParts) {
    const attachment = await repo.getAttachment(image.attachmentId);
    if (!attachment) continue;
    images.push({ type: 'image', data: await blobToBase64(attachment.blob), mimeType: attachment.mime });
  }

  if (images.length > 0) {
    const blocks: (TextContent | ImageContent)[] = [];
    if (content.trim()) blocks.push({ type: 'text', text: content });
    blocks.push(...images);
    return { role: 'user', content: blocks, timestamp: message.createdAt };
  }
  return { role: 'user', content, timestamp: message.createdAt };
}

function assistantShell(content: AssistantMessage['content'], model: Model<Api>, timestamp: number): AssistantMessage {
  return {
    role: 'assistant',
    content,
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: emptyCost(),
    },
    stopReason: 'stop',
    timestamp,
  };
}

/**
 * Our storage keeps one assistant row per run, interleaving text, thinking and
 * tool calls. The model needs the canonical turn shape, so the row is expanded
 * back into assistant messages + tool results.
 */
async function assistantToApi(message: ChatMessage, model: Model<Api>): Promise<Message[]> {
  const out: Message[] = [];
  let blocks: (TextContent | { type: 'thinking'; thinking: string } | ToolCall)[] = [];
  const partArgs = (part: ToolPart) => part.args as unknown as ToolCall['arguments'];

  const flush = () => {
    if (blocks.length === 0) return;
    const last = blocks[blocks.length - 1];
    out.push({
      ...assistantShell(blocks, model, message.createdAt),
      stopReason: last?.type === 'toolCall' ? 'toolUse' : 'stop',
    });
    blocks = [];
  };

  for (const part of message.parts) {
    if (part.type === 'text') {
      if (part.text.trim()) blocks.push({ type: 'text', text: part.text });
    } else if (part.type === 'thinking') {
      if (part.text.trim()) blocks.push({ type: 'thinking', thinking: part.text });
    } else if (part.type === 'tool') {
      blocks.push({ type: 'toolCall', id: part.callId, name: part.name, arguments: partArgs(part) });
      flush();
      const content: ToolResultMessage['content'] = [
        { type: 'text', text: part.result?.trim() || part.status },
      ];
      if (part.attachmentId) {
        const attachment = await repo.getAttachment(part.attachmentId);
        if (attachment) {
          content.push({
            type: 'image',
            data: await blobToBase64(attachment.blob),
            mimeType: attachment.mime,
          });
        }
      }
      out.push({
        role: 'toolResult',
        toolCallId: part.callId,
        toolName: part.name,
        content,
        isError: part.status === 'error',
        timestamp: message.createdAt,
      });
    }
  }
  flush();
  return out;
}

async function toApiMessages(branch: ChatMessage[], model: Model<Api>): Promise<Message[]> {
  const messages: Message[] = [];
  for (const message of branch) {
    if (message.status === 'pending' || message.status === 'streaming') continue;
    if (message.role === 'user') {
      messages.push(await userToApi(message));
    } else {
      messages.push(...(await assistantToApi(message, model)));
    }
  }
  return messages;
}

/** Rough char/token estimate; pi-ai reports real overflow and we retry with this trim. */
function approxLength(message: Message): number {
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) return JSON.stringify(content).length;
  return 0;
}

function fitBudget(messages: Message[], payload: RunStartPayload, model: Model<Api>): Message[] {
  const output = payload.params.maxTokens ?? model.maxTokens;
  const budgetChars = Math.max(8_000, Math.floor((model.contextWindow - output - 2_000) * 3.2));
  let used = payload.systemPrompt.length;
  const kept: Message[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    const length = approxLength(message);
    if (kept.length > 0 && used + length > budgetChars) break;
    used += length;
    kept.unshift(message);
  }
  // A tool result without its call is rejected by providers, and a transcript
  // should start with a user message.
  for (;;) {
    const first = kept[0];
    if (!first) break;
    if (first.role === 'toolResult') {
      kept.shift();
      continue;
    }
    if (first.role === 'assistant' && first.stopReason === 'toolUse') {
      kept.shift();
      continue;
    }
    if (first.role !== 'user') kept.shift();
    else break;
  }
  return kept;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const TITLE_SYSTEM_PROMPT =
  'You are a title generator. Output ONLY the conversation title: one line, at most 6 words, in the same language as the user message. No quotes, no trailing punctuation, no preface, no explanation, no acknowledgement. Never describe what you are doing.';

const META_TITLE_PATTERN =
  /(i understand|i'll|i will|sure[,:]?\s|here are|here is|certainly|of course|as requested|title(s)?\b|conversation|provide|sure thing)/i;

function fallbackTitle(firstUserText: string): string {
  return firstUserText.replace(/\s+/g, ' ').trim().slice(0, 40);
}

function cleanTitle(raw: string, firstUserText: string): string {
  const firstLine = raw
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return fallbackTitle(firstUserText);

  let title = firstLine
    .replace(/^[-*•\d.()\s]+/, '')
    .replace(/^["'“”「」]+|["'“”「」]+$/g, '')
    .replace(/\*\*/g, '')
    .trim();

  // Models occasionally answer the prompt instead of following it.
  if (!title || META_TITLE_PATTERN.test(title) || title.length > 70) {
    return fallbackTitle(firstUserText);
  }
  return title.slice(0, 80);
}

async function maybeGenerateTitle(
  conversation: Conversation,
  payload: RunStartPayload,
  firstUserText: string,
): Promise<void> {
  if (conversation.title.trim() || !firstUserText.trim()) return;
  try {
    const model = await resolveModel(payload.config, payload.modelId);
    const result = await registry().completeSimple(
      model,
      {
        systemPrompt: TITLE_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: `<message_to_title>\n${firstUserText.slice(0, 2000)}\n</message_to_title>`,
            timestamp: Date.now(),
          },
        ],
      },
      {
        apiKey: payload.config.apiKey,
        maxTokens: 32,
        temperature: 0.2,
        ...(payload.config.headers ? { headers: payload.config.headers } : {}),
      },
    );
    const title = cleanTitle(textOfContent(result.content), firstUserText);
    if (!title) return;
    await repo.patchConversation(conversation.id, { title, updatedAt: Date.now() });
    emit('conversation.updated', { conversationId: conversation.id, title });
  } catch {
    // A failed title is not worth surfacing; the UI falls back to the preview.
  }
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Request failed';
}

function base64ToBlob(data: string, mime: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

function toolResultText(result: { content?: unknown }): string {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter(
      (block): block is { type: 'text'; text: string } =>
        Boolean(block) && (block as { type?: string }).type === 'text',
    )
    .map((block) => block.text)
    .join('\n');
  return text.length > TOOL_RESULT_CHARS ? `${text.slice(0, TOOL_RESULT_CHARS)}\n…` : text;
}

function toolResultImage(result: { content?: unknown }): ImageContent | undefined {
  const content = Array.isArray(result.content) ? result.content : [];
  return content.find(
    (block): block is ImageContent =>
      Boolean(block) && (block as { type?: string }).type === 'image',
  );
}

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

async function startRun(payload: RunStartPayload): Promise<void> {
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
    abort: () => {},
    aborted: false,
    conversationId: payload.conversationId,
    messageId: assistant.id,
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
    const history = fitBudget(await toApiMessages(branch, model), payload, model);

    const tools: AgentTool<any>[] = payload.browserControl ? createBrowserTools() : [];
    const systemPrompt = payload.browserControl
      ? `${payload.systemPrompt}\n\n${AGENT_SYSTEM_PROMPT}`
      : payload.systemPrompt;

    const agent = new Agent({
      initialState: {
        systemPrompt,
        model,
        thinkingLevel: payload.params.thinking && payload.params.thinking !== 'off' ? payload.params.thinking : 'off',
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

    run.abort = () => {
      run.aborted = true;
      agent.abort();
    };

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

    await agent.continue();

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

  activeRuns.delete(payload.runId);
  await repo.finishRun(payload.runId, status === 'complete' ? 'done' : status === 'aborted' ? 'aborted' : 'error');

  if (usage) {
    emit('run.usage', { runId: payload.runId, input: usage.input, output: usage.output, cost: usage.cost });
  }
  emit('run.done', {
    runId: payload.runId,
    status,
    error: status === 'error' && errorText ? { code: code ?? 'unknown', message: errorText } : undefined,
  });

  const finalText = parts
    .filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join(' ');
  const preview = (finalText || errorText || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (preview) {
    await repo.patchConversation(conversation.id, { preview, updatedAt: Date.now() });
    emit('conversation.updated', { conversationId: conversation.id, preview });
  } else {
    await repo.patchConversation(conversation.id, { updatedAt: Date.now() });
  }

  if (status === 'complete') {
    const branch = await repo.pathTo(conversation.id, payload.parentId);
    const firstUser = branch.find((message) => message.role === 'user');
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

function abortRun(runId: string): void {
  activeRuns.get(runId)?.abort();
}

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
    case 'run.start':
      void startRun(envelope.payload as RunStartPayload);
      break;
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

  const interrupted = await repo.reconcileInterruptedRuns();
  for (const conversationId of interrupted) {
    emit('conversation.updated', { conversationId });
  }
}
