import type { ProviderModel } from '@/core/types';
import { BUILTIN_BASE_URLS } from '@/core/llm/protocol';

interface ProbeInput {
  kind: 'builtin' | 'openai-compatible' | 'anthropic-compatible';
  baseUrl?: string;
  apiKey: string;
  headers?: Record<string, string>;
  builtinBaseUrl?: string;
}

interface ModelsResponse {
  data?: { id?: string; name?: string }[];
  models?: { id?: string; name?: string }[];
}

function candidateUrls(input: ProbeInput): string[] {
  const base = (input.baseUrl?.trim() || input.builtinBaseUrl || '').replace(/\/+$/, '');
  if (!base) return [];
  const urls = [`${base}/models`];
  if (!/\/v\d+$/i.test(base)) urls.push(`${base}/v1/models`);
  return urls;
}

/** Best-effort model discovery for OpenAI- and Anthropic-compatible endpoints. */
export async function probeModels(input: ProbeInput): Promise<ProviderModel[]> {
  const urls = candidateUrls(input);
  if (urls.length === 0) throw new Error('Base URL is required');

  const useAnthropicHeaders = input.kind === 'anthropic-compatible';
  let lastError = '';

  for (const url of urls) {
    try {
      const response = await fetch(url, {
        headers: {
          ...(useAnthropicHeaders
            ? {
                'x-api-key': input.apiKey,
                'anthropic-version': '2023-06-01',
                'anthropic-dangerous-direct-browser-access': 'true',
              }
            : { Authorization: `Bearer ${input.apiKey}` }),
          ...(input.headers ?? {}),
        },
      });
      if (!response.ok) {
        lastError = `${response.status} ${response.statusText}`;
        continue;
      }
      const body = (await response.json()) as ModelsResponse;
      const list = body.data ?? body.models ?? [];
      const models = list
        .filter((entry): entry is { id: string; name?: string } => Boolean(entry?.id))
        .map((entry) => ({ id: entry.id, label: entry.name }));
      if (models.length > 0) return models;
      lastError = 'No models returned';
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(lastError || 'Could not fetch models');
}

export function builtinBaseUrl(providerId: string): string | undefined {
  return providerId in BUILTIN_BASE_URLS
    ? BUILTIN_BASE_URLS[providerId as keyof typeof BUILTIN_BASE_URLS]
    : undefined;
}
