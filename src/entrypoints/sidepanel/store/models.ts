import { state, setState } from './state';
import { enabledProviders, modelsFor } from './selectors';

/** Provider/model selection and the derived `models` cache. */

export function pickDefaultModel(): void {
  const preferred = state.providers.find(
    (provider) => provider.id === state.settings.defaultProviderConfigId,
  );
  const config = preferred?.enabled ? preferred : enabledProviders()[0];
  if (!config) {
    setState({ activeConfigId: '', activeModelId: '' });
    return;
  }
  const models = modelsFor(config.id);
  const preferredModel = models.find((model) => model.id === state.settings.defaultModelId);
  const modelId = preferredModel?.id ?? models[0]?.id ?? config.models[0]?.id ?? '';
  setState({ activeConfigId: config.id, activeModelId: modelId });
}

export function refreshModels(): void {
  for (const provider of state.providers) {
    setState(
      'models',
      provider.id,
      provider.models.map((model) => ({
        id: model.id,
        name: model.label ?? model.id,
        contextWindow: model.contextWindow ?? 128_000,
        maxTokens: model.maxTokens ?? 8192,
        vision: Boolean(model.vision),
        thinking: Boolean(model.thinking),
      })),
    );
  }
  if (!state.activeModelId) pickDefaultModel();
}
