import type { ProviderConfig, PageContext } from '../types';

export const ENGINE_CHANNEL = 'jarvis:engine';
export const PROTOCOL_VERSION = 1;

export interface ModelInfo {
  id: string;
  name: string;
  contextWindow: number;
  maxTokens: number;
  vision: boolean;
  thinking: boolean;
}

export interface RunStartPayload {
  runId: string;
  conversationId: string;
  parentId: string;
  config: ProviderConfig;
  modelId: string;
  systemPrompt: string;
  params: { temperature?: number; maxTokens?: number; thinking?: 'off' | 'low' | 'medium' | 'high' };
  /** The user granted browser control for this run. */
  browserControl?: boolean;
}

export interface RunStartedPayload {
  runId: string;
  conversationId: string;
  messageId: string;
}

export interface RunDeltaPayload {
  runId: string;
  channel: 'text' | 'thinking';
  delta: string;
}

export interface RunUsagePayload {
  runId: string;
  input: number;
  output: number;
  cost: number;
}

export interface RunToolPayload {
  runId: string;
  callId: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'done' | 'error';
  result?: string;
  durationMs?: number;
  attachmentId?: string;
  mime?: string;
}

export interface RunDonePayload {
  runId: string;
  status: 'complete' | 'aborted' | 'error';
  error?: { code: string; message: string };
}

export interface ConversationUpdatedPayload {
  conversationId: string;
  title?: string;
  preview?: string;
}

export interface Envelope {
  v: number;
  id: string;
  replyTo?: string;
  kind: 'cmd' | 'evt' | 'ack';
  type: string;
  payload: unknown;
}


/** Provider id used inside the pi-ai registry. */
export function registryProviderId(config: ProviderConfig): string {
  return config.kind === 'builtin' ? config.providerId : `cfg-${config.id}`;
}

export function pageToPrompt(page: PageContext): string {
  return `<page_context url="${escapeAttr(page.url)}" title="${escapeAttr(page.title)}">\n${page.text}\n</page_context>`;
}

function escapeAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}
