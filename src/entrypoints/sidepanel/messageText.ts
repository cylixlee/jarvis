import type { ChatMessage, Part } from '@/core/types';

export function formatDuration(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

type TextPart = Extract<Part, { type: 'text' }>;

function joinText(parts: Part[]): string {
  return parts
    .filter((part): part is TextPart => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n');
}

/** All text in the message, narration included. Used when editing a user turn. */
export function textOf(message: ChatMessage): string {
  return joinText(message.parts);
}

export function lastToolIndex(message: ChatMessage): number {
  for (let index = message.parts.length - 1; index >= 0; index -= 1) {
    if (message.parts[index]?.type === 'tool') return index;
  }
  return -1;
}

/**
 * A model talking between tool calls ("Let me open that page") is narrating, not
 * answering: its own scratchpad, meaningful only next to the tool call it
 * introduces. Only the text after the last tool call is the reply, so the body
 * must never glue the two together.
 */
export function answerOf(message: ChatMessage): string {
  return joinText(message.parts.slice(lastToolIndex(message) + 1));
}
