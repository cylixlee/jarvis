import type { BuiltinProviderId, ProviderConfig, ProviderKind } from './types';

export type ProbeAuth = 'bearer' | 'x-api-key' | 'x-goog';

export interface KnownProvider {
  id: BuiltinProviderId;
  label: string;
  /** Default endpoint used for model discovery (and as the request base URL). */
  baseUrl: string;
  auth: ProbeAuth;
}

/** Built-in providers we know how to reach for model discovery. */
export const KNOWN_PROVIDERS: KnownProvider[] = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', auth: 'bearer' },
  { id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', auth: 'x-api-key' },
  {
    id: 'google',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    auth: 'x-goog',
  },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', auth: 'bearer' },
  { id: 'zai', label: 'Z.AI', baseUrl: 'https://api.z.ai/api/paas/v4', auth: 'bearer' },
  { id: 'xai', label: 'xAI', baseUrl: 'https://api.x.ai/v1', auth: 'bearer' },
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', auth: 'bearer' },
  { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', auth: 'bearer' },
  { id: 'moonshotai', label: 'Moonshot (Kimi)', baseUrl: 'https://api.moonshot.ai/v1', auth: 'bearer' },
  { id: 'minimax', label: 'MiniMax', baseUrl: 'https://api.minimax.io/v1', auth: 'bearer' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', auth: 'bearer' },
];

export function knownProvider(id: string): KnownProvider | undefined {
  return KNOWN_PROVIDERS.find((provider) => provider.id === id);
}

export function knownProviderLabel(id: string): string {
  return knownProvider(id)?.label ?? id;
}

export type ProviderTypeValue = BuiltinProviderId | 'openai-compatible' | 'anthropic-compatible';

export function parseProviderType(value: string): { kind: ProviderKind; providerId: ProviderConfig['providerId'] } {
  if (value === 'openai-compatible') return { kind: 'openai-compatible', providerId: 'custom' };
  if (value === 'anthropic-compatible') return { kind: 'anthropic-compatible', providerId: 'custom' };
  return { kind: 'builtin', providerId: value as BuiltinProviderId };
}

export function providerTypeValue(config: ProviderConfig): ProviderTypeValue {
  return config.kind === 'builtin' ? (config.providerId as BuiltinProviderId) : config.kind;
}
