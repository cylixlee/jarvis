import {
  createModels,
  createProvider,
  type Api,
  type MutableModels,
  type Model,
  type Provider,
  type ProviderAuth,
} from '@earendil-works/pi-ai';
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import type { ProviderConfig } from '../types';
import { registryProviderId, type ModelInfo } from './protocol';

/**
 * We never rely on pi-ai's credential store: every request carries its own key.
 * The auth below only exists so Models considers the provider "configured";
 * the explicit `apiKey` passed per request wins (see Models.applyAuth).
 */
const keylessAuth: ProviderAuth = {
  apiKey: {
    name: 'API key',
    resolve: async () => ({ auth: {} }),
  },
};

let collection: MutableModels | null = null;

export function registry(): MutableModels {
  collection ??= createModels({ identity: { attribution: null } });
  return collection;
}

function cacheLoader(load: () => Promise<unknown>): () => Promise<Provider<Api>> {
  let cached: Promise<Provider<Api>> | null = null;
  return () => {
    cached ??= load().then((provider) => provider as Provider<Api>);
    return cached;
  };
}

const builtinLoaders: Record<string, () => Promise<Provider<Api>>> = {
  openai: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/openai')).openaiProvider()),
  anthropic: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/anthropic')).anthropicProvider()),
  google: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/google')).googleProvider()),
  deepseek: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/deepseek')).deepseekProvider()),
  zai: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/zai')).zaiProvider()),
  xai: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/xai')).xaiProvider()),
  groq: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/groq')).groqProvider()),
  mistral: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/mistral')).mistralProvider()),
  moonshotai: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/moonshotai')).moonshotaiProvider()),
  minimax: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/minimax')).minimaxProvider()),
  openrouter: cacheLoader(async () => (await import('@earendil-works/pi-ai/providers/openrouter')).openrouterProvider()),
};

const registered = new Set<string>();

export async function ensureProvider(config: ProviderConfig): Promise<string> {
  const providerId = registryProviderId(config);
  const cacheKey = `${providerId}|${config.baseUrl ?? ''}|${config.models.map((model) => model.id).join(',')}`;
  if (registered.has(cacheKey)) return providerId;

  if (config.kind === 'builtin') {
    const loader = builtinLoaders[config.providerId];
    if (!loader) throw new Error(`Unknown provider "${config.providerId}"`);
    registry().setProvider(await loader());
  } else {
    const baseUrl = (config.baseUrl ?? '').trim().replace(/\/+$/, '');
    if (!baseUrl) throw new Error('Base URL is required for compatible providers');
    if (config.models.length === 0) throw new Error('Add at least one model to this provider');

    if (config.kind === 'anthropic-compatible') {
      registry().setProvider(
        createProvider({
          id: providerId,
          name: config.label,
          baseUrl,
          auth: keylessAuth,
          models: config.models.map((model) => ({
            id: model.id,
            name: model.label ?? model.id,
            api: 'anthropic-messages' as const,
            provider: providerId,
            baseUrl,
            reasoning: Boolean(model.thinking),
            input: model.vision ? (['text', 'image'] as const) : (['text'] as const),
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: model.contextWindow ?? 128_000,
            maxTokens: model.maxTokens ?? 8192,
          })),
          api: anthropicMessagesApi(),
        }),
      );
    } else {
      registry().setProvider(
        createProvider({
          id: providerId,
          name: config.label,
          baseUrl,
          auth: keylessAuth,
          models: config.models.map((model) => ({
            id: model.id,
            name: model.label ?? model.id,
            api: 'openai-completions' as const,
            provider: providerId,
            baseUrl,
            reasoning: Boolean(model.thinking),
            input: model.vision ? (['text', 'image'] as const) : (['text'] as const),
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: model.contextWindow ?? 128_000,
            maxTokens: model.maxTokens ?? 8192,
          })),
          api: openAICompletionsApi(),
        }),
      );
    }
  }

  registered.add(cacheKey);
  return providerId;
}

export async function resolveModel(config: ProviderConfig, modelId: string): Promise<Model<Api>> {
  const providerId = await ensureProvider(config);
  const found = registry().getModel(providerId, modelId);
  const baseUrl = config.baseUrl?.trim().replace(/\/+$/, '');
  if (found) return baseUrl ? { ...found, baseUrl } : found;

  if (config.kind !== 'builtin') {
    throw new Error(`Model "${modelId}" is not available in "${config.label}"`);
  }

  // The model came from the provider's own `/models` list but is unknown to the
  // bundled catalog (newer releases, aliases, fine-tunes). Reuse the provider's
  // catalog defaults for API/baseUrl/cost and let the user's config fill the rest.
  const defaults = registry().getModels(providerId)[0];
  if (!defaults) throw new Error(`Provider "${config.label}" exposes no models`);
  const configured = config.models.find((model) => model.id === modelId);
  const input: Model<Api>['input'] =
    configured?.vision === false ? ['text'] : ['text', 'image'];

  return {
    id: modelId,
    name: configured?.label ?? modelId,
    api: defaults.api,
    provider: providerId,
    baseUrl: baseUrl || defaults.baseUrl,
    reasoning: Boolean(configured?.thinking),
    input,
    cost: defaults.cost,
    contextWindow: configured?.contextWindow ?? defaults.contextWindow ?? 128_000,
    maxTokens: configured?.maxTokens ?? 8192,
  };
}

export async function listModels(config: ProviderConfig): Promise<ModelInfo[]> {
  return config.models.map((model) => ({
    id: model.id,
    name: model.label ?? model.id,
    contextWindow: model.contextWindow ?? 128_000,
    maxTokens: model.maxTokens ?? 8192,
    vision: Boolean(model.vision),
    thinking: Boolean(model.thinking),
  }));
}
