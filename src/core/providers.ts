import type { BuiltinProviderId, ProviderConfig, ProviderKind } from './types';

export interface KnownProvider {
  id: BuiltinProviderId;
  label: string;
}

/** Built-in providers we can offer models and pricing for. */
export const KNOWN_PROVIDERS: KnownProvider[] = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'google', label: 'Google Gemini' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'zai', label: 'Z.AI' },
  { id: 'xai', label: 'xAI' },
  { id: 'groq', label: 'Groq' },
  { id: 'mistral', label: 'Mistral' },
  { id: 'moonshotai', label: 'Moonshot (Kimi)' },
  { id: 'minimax', label: 'MiniMax' },
  { id: 'openrouter', label: 'OpenRouter' },
];

export function knownProviderLabel(id: string): string {
  return KNOWN_PROVIDERS.find((provider) => provider.id === id)?.label ?? id;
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
