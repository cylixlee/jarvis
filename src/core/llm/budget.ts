import type { Api, Message, Model } from '@earendil-works/pi-ai';

/**
 * Rough char/token estimate. The provider still enforces the real limit; an
 * overflow comes back as a classified error, there is no retry here.
 */

function approxLength(message: Message): number {
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) return JSON.stringify(content).length;
  return 0;
}

export interface BudgetInput {
  maxTokens?: number;
  /** Chars of the system prompt that is actually sent, instructions included. */
  systemPromptChars: number;
}

export function fitBudget(messages: Message[], input: BudgetInput, model: Model<Api>): Message[] {
  const output = input.maxTokens ?? model.maxTokens;
  const budgetChars = Math.max(8_000, Math.floor((model.contextWindow - output - 2_000) * 3.2));
  let used = input.systemPromptChars;
  const kept: Message[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    const length = approxLength(message);
    if (kept.length > 0 && used + length > budgetChars) break;
    used += length;
    kept.unshift(message);
  }
  // A tool result without its call is rejected by providers, and a transcript
  // should start with a user message.
  for (;;) {
    const first = kept[0];
    if (!first) break;
    if (first.role === 'toolResult') {
      kept.shift();
      continue;
    }
    if (first.role === 'assistant' && first.stopReason === 'toolUse') {
      kept.shift();
      continue;
    }
    if (first.role !== 'user') kept.shift();
    else break;
  }
  return kept;
}
