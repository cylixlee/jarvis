export type Role = 'user' | 'assistant';

export type MessageStatus = 'pending' | 'streaming' | 'complete' | 'aborted' | 'error' | 'interrupted';

export interface TextPart {
  type: 'text';
  text: string;
}

export interface ThinkingPart {
  type: 'thinking';
  text: string;
}

export interface PagePart {
  type: 'page';
  url: string;
  title: string;
  /** Markdown extracted from the page (or the raw text fallback). */
  text: string;
  truncated: boolean;
  chars: number;
}

export interface ImagePart {
  type: 'image';
  attachmentId: string;
  mime: string;
  name?: string;
}

/** A browser tool call performed by the agent during a reply. */
export interface ToolPart {
  type: 'tool';
  callId: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'done' | 'error';
  result?: string;
  durationMs?: number;
  /** Screenshot output, stored as an attachment. */
  attachmentId?: string;
  mime?: string;
}

export type Part = TextPart | ThinkingPart | PagePart | ImagePart | ToolPart;

export interface MessageUsage {
  input: number;
  output: number;
  total: number;
  cost: number;
}

export interface MessageError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  parentId: string | null;
  role: Role;
  parts: Part[];
  status: MessageStatus;
  error?: MessageError;
  usage?: MessageUsage;
  modelId: string;
  providerId: string;
  runId?: string;
  createdAt: number;
  /** Wall-clock time the reply took, set when the run settles. */
  durationMs?: number;
}

export type ThinkingOpt = 'off' | 'low' | 'medium' | 'high';

export interface ChatParams {
  temperature?: number;
  maxTokens?: number;
  thinking?: ThinkingOpt;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  providerConfigId: string;
  modelId: string;
  systemPrompt?: string;
  params: ChatParams;
  activeLeafId?: string;
  messageCount: number;
  preview: string;
}

export interface Attachment {
  id: string;
  conversationId: string;
  mime: string;
  name?: string;
  blob: Blob;
  createdAt: number;
}

export interface RunRecord {
  id: string;
  conversationId: string;
  messageId: string;
  status: 'running' | 'done' | 'aborted' | 'error';
  startedAt: number;
  finishedAt?: number;
}

export type BuiltinProviderId =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'deepseek'
  | 'zai'
  | 'xai'
  | 'groq'
  | 'mistral'
  | 'moonshotai'
  | 'minimax'
  | 'openrouter';

export type ProviderKind = 'builtin' | 'openai-compatible' | 'anthropic-compatible';

export interface ProviderModel {
  id: string;
  label?: string;
  vision?: boolean;
  thinking?: boolean;
  contextWindow?: number;
  maxTokens?: number;
}

export interface ProviderConfig {
  id: string;
  label: string;
  kind: ProviderKind;
  providerId: BuiltinProviderId | 'custom';
  apiKey: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  models: ProviderModel[];
  enabled: boolean;
}

export interface PageContext {
  url: string;
  title: string;
  text: string;
  truncated: boolean;
  chars: number;
}

export interface SelectionAction {
  /** Built-in action id; when present the label comes from i18n. */
  id?: 'explain' | 'translate' | 'rewrite' | 'summarize';
  label: string;
  promptTemplate: string;
}

export interface Settings {
  schemaVersion: 1;
  locale: 'auto' | 'en' | 'zh-CN';
  theme: 'auto' | 'light' | 'dark';
  defaultProviderConfigId?: string;
  defaultModelId?: string;
  defaultSystemPrompt: string;
  sendKey: 'enter' | 'mod+enter';
  pageContext: {
    enabled: boolean;
    autoAttach: boolean;
    maxChars: number;
    blocklist: string[];
  };
  selectionActions: SelectionAction[];
  thinkingDefault: ThinkingOpt;
  showUsage: boolean;
  onboardingDone: boolean;
  /** The user granted Jarvis control over every tab. */
  browserControl: boolean;
}

export const DEFAULT_SYSTEM_PROMPT =
  'You are Jarvis, a helpful assistant living in the browser sidebar. Answer concisely and use Markdown when it helps. Reply in the same language the user writes in.';

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: 1,
  locale: 'auto',
  theme: 'auto',
  defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
  sendKey: 'enter',
  pageContext: {
    enabled: true,
    autoAttach: true,
    maxChars: 30000,
    blocklist: [],
  },
  selectionActions: [
    { id: 'explain', label: '', promptTemplate: 'Explain the following selection from "{{title}}":\n\n{{selection}}' },
    { id: 'translate', label: '', promptTemplate: 'Translate the following selection into English (if it is already English, translate it into Chinese):\n\n{{selection}}' },
    { id: 'rewrite', label: '', promptTemplate: 'Rewrite the following selection more clearly, keep the meaning and the original language:\n\n{{selection}}' },
    { id: 'summarize', label: '', promptTemplate: 'Summarize the following selection in a few bullet points:\n\n{{selection}}' },
  ],
  thinkingDefault: 'off',
  showUsage: true,
  onboardingDone: false,
  browserControl: false,
};
