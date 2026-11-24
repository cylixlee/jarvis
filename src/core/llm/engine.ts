import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  Context,
  ImageContent,
  Message,
  Model,
  TextContent,
  UserMessage,
} from '@earendil-works/pi-ai';
import type { ChatMessage, Conversation, ImagePart, MessageUsage, PagePart, Part } from '../types';
import * as repo from '../storage/repos';
import { uid } from '../storage/db';
import {
  ENGINE_CHANNEL,
  PROTOCOL_VERSION,
  pageToPrompt,
  type Envelope,
  type RunStartPayload,
} from './protocol';
import { listModels, registry, resolveModel } from './registry';

interface ActiveRun {
  controller: AbortController;
  conversationId: string;
  messageId: string;
}

const activeRuns = new Map<string, ActiveRun>();
let channel: BroadcastChannel | null = null;
let started = false;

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

function partsOf(text: string, thinking: string): Part[] {
  const parts: Part[] = [];
  if (thinking.trim()) parts.push({ type: 'thinking', text: thinking });
  if (text.trim()) parts.push({ type: 'text', text });
  return parts;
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

function toUsage(message: AssistantMessage): MessageUsage {
  return {
    input: message.usage.input,
    output: message.usage.output,
    total: message.usage.totalTokens,
    cost: message.usage.cost.total,
  };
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
    const pageBlock = pageToPrompt({ url: page.url, title: page.title, text: page.text, truncated: page.truncated, chars: page.chars });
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

function assistantToApi(message: ChatMessage, model: Model<Api>): AssistantMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: textOfParts(message.parts) }],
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
    timestamp: message.createdAt,
  };
}

function textOfParts(parts: Part[]): string {
  return parts
    .filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n');
}

async function buildContext(payload: RunStartPayload, model: Model<Api>): Promise<Context> {
  const branch = await repo.pathTo(payload.conversationId, payload.parentId);
  const messages: Message[] = [];
  for (const message of branch) {
    if (message.status === 'pending' || message.status === 'streaming') continue;
    if (message.role === 'user') {
      messages.push(await userToApi(message));
    } else {
      const text = textOfParts(message.parts);
      if (!text.trim()) continue;
      messages.push(assistantToApi(message, model));
    }
  }
  return { systemPrompt: payload.systemPrompt, messages: fitBudget(messages, payload, model) };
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

  const controller = new AbortController();
  activeRuns.set(payload.runId, { controller, conversationId: payload.conversationId, messageId: assistant.id });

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

  let text = '';
  let thinking = '';
  let finalMessage: AssistantMessage | null = null;
  let errorText: string | null = null;
  let aborted = false;
  let lastFlush = 0;

  try {
    const model = await resolveModel(payload.config, payload.modelId);
    const context = await buildContext(payload, model);
    const stream = registry().streamSimple(model, context, {
      apiKey: payload.config.apiKey,
      ...(payload.config.headers ? { headers: payload.config.headers } : {}),
      signal: controller.signal,
      ...(payload.params.temperature !== undefined ? { temperature: payload.params.temperature } : {}),
      ...(payload.params.maxTokens !== undefined ? { maxTokens: payload.params.maxTokens } : {}),
      ...(payload.params.thinking && payload.params.thinking !== 'off' ? { reasoning: payload.params.thinking } : {}),
    });

    for await (const event of stream) {
      if (event.type === 'text_delta') {
        text += event.delta;
        emit('run.delta', { runId: payload.runId, channel: 'text', delta: event.delta });
      } else if (event.type === 'thinking_delta') {
        thinking += event.delta;
        emit('run.delta', { runId: payload.runId, channel: 'thinking', delta: event.delta });
      } else if (event.type === 'done') {
        finalMessage = event.message;
      } else if (event.type === 'error') {
        finalMessage = event.error;
        errorText = event.error.errorMessage ?? 'Request failed';
        aborted = event.reason === 'aborted';
      }

      if (event.type === 'text_delta' || event.type === 'thinking_delta') {
        const now = Date.now();
        if (now - lastFlush > 150) {
          lastFlush = now;
          await repo.putMessage({ ...assistant, parts: partsOf(text, thinking) });
        }
      }
    }
  } catch (error) {
    if (controller.signal.aborted) {
      aborted = true;
    } else {
      errorText = errorMessageOf(error);
    }
  }

  const finalText = finalMessage ? textOfContent(finalMessage.content) : text;
  const finalThinking = finalMessage ? thinkingOfContent(finalMessage.content) : thinking;
  const usage = finalMessage && !errorText ? toUsage(finalMessage) : undefined;
  const status = aborted ? 'aborted' : errorText ? 'error' : 'complete';
  const code = errorText ? classify(errorText) : undefined;

  await repo.putMessage({
    ...assistant,
    parts: partsOf(finalText, finalThinking),
    status,
    usage,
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

  const preview = (finalText || errorText || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  await repo.patchConversation(conversation.id, { preview, updatedAt: Date.now() });
  emit('conversation.updated', { conversationId: conversation.id, preview });

  if (status === 'complete') {
    const branch = await repo.pathTo(conversation.id, payload.parentId);
    const firstUser = branch.find((message) => message.role === 'user');
    if (firstUser) {
      const firstUserText = textOfParts(firstUser.parts);
      // Let the title request settle in the background; never block the stream lifecycle.
      void sleep(0).then(() => maybeGenerateTitle(conversation, payload, firstUserText));
    }
  }
}

function abortRun(runId: string): void {
  activeRuns.get(runId)?.controller.abort();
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
