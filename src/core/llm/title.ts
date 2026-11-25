import type { Conversation } from '../types';
import * as repo from '../storage/repos';
import { registry, resolveModel } from './registry';
import type { RunStartPayload } from './protocol';
import { emit } from './bus';
import { textOfContent } from './history';

/** Post-run title generation. Best effort: a failure never surfaces. */

const TITLE_SYSTEM_PROMPT =
  'You are a title generator. Output ONLY the conversation title: one line, at most 6 words, in the same language as the user message. No quotes, no trailing punctuation, no preface, no explanation, no acknowledgement. Never describe what you are doing.';

const META_TITLE_PATTERN =
  /(i understand|i'll|i will|sure[,:]?\s|here are|here is|certainly|of course|as requested|title(s)?\b|conversation|provide|sure thing)/i;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fallbackTitle(firstUserText: string): string {
  return firstUserText.replace(/\s+/g, ' ').trim().slice(0, 40);
}

function cleanTitle(raw: string, firstUserText: string): string {
  const firstLine = raw
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return fallbackTitle(firstUserText);

  const title = firstLine
    .replace(/^[-*•\d.()\s]+/, '')
    .replace(/^["'“”「」]+|["'“”「」]+$/g, '')
    .replace(/\*\*/g, '')
    .trim();

  // Models occasionally answer the prompt instead of following it.
  if (!title || META_TITLE_PATTERN.test(title) || title.length > 70) {
    return fallbackTitle(firstUserText);
  }
  return title.slice(0, 80);
}

export async function maybeGenerateTitle(
  conversation: Conversation,
  payload: RunStartPayload,
  firstUserText: string,
): Promise<void> {
  if (conversation.title.trim() || !firstUserText.trim()) return;
  try {
    const model = await resolveModel(payload.config, payload.modelId);
    const result = await registry().completeSimple(
      model,
      {
        systemPrompt: TITLE_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: `<message_to_title>\n${firstUserText.slice(0, 2000)}\n</message_to_title>`,
            timestamp: Date.now(),
          },
        ],
      },
      {
        apiKey: payload.config.apiKey,
        maxTokens: 32,
        temperature: 0.2,
        ...(payload.config.headers ? { headers: payload.config.headers } : {}),
      },
    );
    const title = cleanTitle(textOfContent(result.content), firstUserText);
    if (!title) return;
    await repo.patchConversation(conversation.id, { title, updatedAt: Date.now() });
    emit('conversation.updated', { conversationId: conversation.id, title });
  } catch {
    // A failed title is not worth surfacing; the UI falls back to the preview.
  }
}
