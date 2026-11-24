import { storage } from 'wxt/utils/storage';
import { plain } from '../plain';
import type { ProviderConfig } from '../types';

export const providersItem = storage.defineItem<ProviderConfig[]>('local:providers.v1', {
  fallback: [],
});

export async function loadProviders(): Promise<ProviderConfig[]> {
  return (await providersItem.getValue()) ?? [];
}

export async function saveProviders(next: ProviderConfig[]): Promise<void> {
  await providersItem.setValue(plain(next));
}
