import type { ProviderModel, BuiltinProviderId, ProviderKind } from '@/core/types';
import { knownProvider, type ProbeAuth } from '@/core/providers';

interface ProbeInput {
  kind: ProviderKind;
  providerId?: BuiltinProviderId | 'custom';
  baseUrl?: string;
  apiKey: string;
  headers?: Record<string, string>;
}

interface ModelsResponse {
  data?: { id?: string; name?: string; display_name?: string }[];
  models?: { id?: string; name?: string; displayName?: string }[];
}

function authHeaders(auth: ProbeAuth, apiKey: string): Record<string, string> {
  switch (auth) {
    case 'x-api-key':
      return {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      };
    case 'x-goog':
      return { 'x-goog-api-key': apiKey };
    default:
      return { Authorization: `Bearer ${apiKey}` };
  }
}

function resolveAuth(input: ProbeInput): ProbeAuth {
  if (input.kind === 'anthropic-compatible') return 'x-api-key';
  if (input.kind === 'openai-compatible') return 'bearer';
  return knownProvider(input.providerId ?? '')?.auth ?? 'bearer';
}

function resolveBaseUrl(input: ProbeInput): string {
  const configured = input.baseUrl?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (input.providerId) return knownProvider(input.providerId)?.baseUrl ?? '';
  return '';
}

function candidateUrls(base: string): string[] {
  if (!base) return [];
  const urls = [`${base}/models`];
  if (!/\/v\d+(beta|alpha)?$/i.test(base)) urls.push(`${base}/v1/models`);
  return urls;
}

function normalize(entries: ModelsResponse['data'] | ModelsResponse['models']): ProviderModel[] {
  if (!entries) return [];
  const models: ProviderModel[] = [];
  for (const entry of entries) {
    const record = entry as { id?: string; name?: string; displayName?: string; display_name?: string };
    const raw = record.id ?? record.name ?? '';
    const id = raw.startsWith('models/') ? raw.slice('models/'.length) : raw;
    if (!id) continue;
    const display = record.displayName ?? record.display_name ?? record.name;
    const label = display && display !== id && !display.startsWith('models/') ? display : undefined;
    models.push(label ? { id, label } : { id });
  }
  return models;
}

/** Discover models through the provider's own `/models` endpoint. */
export async function probeModels(input: ProbeInput): Promise<ProviderModel[]> {
  const base = resolveBaseUrl(input);
  const urls = candidateUrls(base);
  if (urls.length === 0) throw new Error('Base URL is required');

  const headers = { ...authHeaders(resolveAuth(input), input.apiKey), ...(input.headers ?? {}) };
  let lastError = '';

  for (const url of urls) {
    try {
      const response = await fetch(url, { headers });
      if (!response.ok) {
        lastError = `${response.status} ${response.statusText}`;
        continue;
      }
      const body = (await response.json()) as ModelsResponse;
      const models = normalize(body.data ?? body.models);
      if (models.length > 0) return models;
      lastError = 'No models returned';
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(lastError || 'Could not fetch models');
}
