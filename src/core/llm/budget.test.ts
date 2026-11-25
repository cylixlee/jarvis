import { describe, expect, it } from 'vitest';
import type { Api, Message, Model } from '@earendil-works/pi-ai';
import { fitBudget } from './budget';

const model = (contextWindow: number, maxTokens: number) =>
  ({ contextWindow, maxTokens }) as unknown as Model<Api>;

const user = (text: string): Message =>
  ({ role: 'user', content: text, timestamp: 0 }) as unknown as Message;

const assistant = (text: string): Message =>
  ({ role: 'assistant', content: text, timestamp: 0 }) as unknown as Message;

const toolResult = (): Message =>
  ({ role: 'toolResult', toolCallId: 't1', toolName: 'click', content: [], timestamp: 1 }) as unknown as Message;

const toolUseAssistant = (): Message =>
  ({ role: 'assistant', content: [], stopReason: 'toolUse', timestamp: 1 }) as unknown as Message;

/** 10k context, 1k output → 7000 * 3.2 = 22400 chars. */
const roomy = model(10_000, 1_000);
/** Floors the budget at 8000 chars. */
const tiny = model(1_000, 100);

describe('fitBudget', () => {
  it('keeps the whole transcript when it fits', () => {
    const messages = [user('hello'), assistant('hi'), user('again')];
    const kept = fitBudget(messages, { systemPromptChars: 0 }, roomy);
    expect(kept).toEqual(messages);
  });

  it('drops from the front once the budget is exceeded', () => {
    const messages = [user('a'.repeat(4000)), assistant('b'.repeat(4000)), user('c'.repeat(4000))];
    const kept = fitBudget(messages, { systemPromptChars: 0 }, tiny);
    // Only the newest fits; the assistant before it is then trimmed away too.
    expect(kept).toHaveLength(1);
    expect(kept[0]).toBe(messages[2]);
  });

  it('counts the system prompt that is actually sent', () => {
    const messages = [user('a'.repeat(3000)), assistant('b'.repeat(3000))];
    const withoutPrompt = fitBudget(messages, { systemPromptChars: 0 }, tiny);
    expect(withoutPrompt).toHaveLength(2);

    const withPrompt = fitBudget(messages, { systemPromptChars: 6000 }, tiny);
    expect(withPrompt).toEqual([]);
  });

  it('keeps the newest message even when it alone is oversized', () => {
    const oversized = user('a'.repeat(20_000));
    const kept = fitBudget([oversized], { systemPromptChars: 0 }, tiny);
    expect(kept).toEqual([oversized]);
  });

  it('never returns a transcript that starts with a tool result', () => {
    const messages = [toolResult(), toolUseAssistant(), user('question')];
    const kept = fitBudget(messages, { systemPromptChars: 0 }, roomy);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toBe(messages[2]);
  });

  it('drops a leading assistant message', () => {
    const messages = [assistant('stray'), user('question')];
    const kept = fitBudget(messages, { systemPromptChars: 0 }, roomy);
    expect(kept).toEqual([messages[1]]);
  });

  it('prefers the provider maxTokens over the run params', () => {
    const messages = [user('a'.repeat(4000)), user('b'.repeat(4000)), user('c'.repeat(4000))];
    // A 9000-token output floors the budget at 8000 chars: two messages fit.
    const capped = fitBudget(messages, { systemPromptChars: 0 }, model(10_000, 9_000));
    expect(capped).toHaveLength(2);
    // An explicit maxTokens raises the budget enough for all three.
    const explicit = fitBudget(messages, { maxTokens: 100, systemPromptChars: 0 }, model(10_000, 9_000));
    expect(explicit).toHaveLength(3);
  });
});
