import type { MessageUsage } from '../types';

export function toUsage(input: number, output: number, cost: number): MessageUsage {
  return { input, output, total: input + output, cost };
}

/**
 * Providers report failures as free text, so the code is guessed from the
 * message. It only drives `retryable` in the UI, never control flow.
 */
export function classify(message: string): string {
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

export function isRetryable(code: string): boolean {
  return code === 'rate_limit' || code === 'network' || code === 'unknown';
}

export function errorMessageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Request failed';
}
