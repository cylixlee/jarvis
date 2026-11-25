import { describe, expect, it } from 'vitest';
import { classify, errorMessageOf, isRetryable, toUsage } from './errors';

describe('classify', () => {
  it.each([
    ['401 Unauthorized', 'auth'],
    ['invalid api key', 'auth'],
    ['429 Too Many Requests', 'rate_limit'],
    ['rate limit exceeded', 'rate_limit'],
    ['maximum context length exceeded', 'context_overflow'],
    ['context too long', 'context_overflow'],
    ['TypeError: Failed to fetch', 'network'],
    ['socket closed', 'unknown'],
  ])('maps %s to %s', (message, code) => {
    expect(classify(message)).toBe(code);
  });
});

describe('isRetryable', () => {
  it('offers a retry for transient failures only', () => {
    expect(isRetryable('rate_limit')).toBe(true);
    expect(isRetryable('network')).toBe(true);
    expect(isRetryable('unknown')).toBe(true);
    expect(isRetryable('auth')).toBe(false);
    expect(isRetryable('context_overflow')).toBe(false);
    expect(isRetryable('busy')).toBe(false);
  });
});

describe('errorMessageOf', () => {
  it('unwraps errors, strings and everything else', () => {
    expect(errorMessageOf(new Error('boom'))).toBe('boom');
    expect(errorMessageOf('plain')).toBe('plain');
    expect(errorMessageOf({ weird: true })).toBe('Request failed');
  });
});

describe('toUsage', () => {
  it('sums input and output into total', () => {
    expect(toUsage(10, 5, 0.25)).toEqual({ input: 10, output: 5, total: 15, cost: 0.25 });
  });
});
