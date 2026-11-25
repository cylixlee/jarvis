import { describe, expect, it } from 'vitest';
import type { ChatMessage, Part } from '@/core/types';
import { answerOf, formatDuration, lastToolIndex, textOf } from './messageText';

function message(parts: Part[]): ChatMessage {
  return {
    id: 'm1',
    conversationId: 'c1',
    parentId: null,
    role: 'assistant',
    parts,
    status: 'complete',
    modelId: 'model',
    providerId: 'provider',
    createdAt: 0,
  };
}

const text = (value: string): Part => ({ type: 'text', text: value });
const thinking = (value: string): Part => ({ type: 'thinking', text: value });
const tool = (callId: string): Part => ({
  type: 'tool',
  callId,
  name: 'click',
  args: {},
  status: 'done',
  result: 'ok',
});

describe('lastToolIndex', () => {
  it('returns -1 without tool calls', () => {
    expect(lastToolIndex(message([text('hello')]))).toBe(-1);
  });

  it('returns the last tool call, not the first', () => {
    const parts = [tool('a'), text('mid'), tool('b'), text('end')];
    expect(lastToolIndex(message(parts))).toBe(2);
  });
});

describe('answerOf', () => {
  it('only returns text after the last tool call', () => {
    const parts = [thinking('hmm'), text('let me look'), tool('a'), text('the answer')];
    expect(answerOf(message(parts))).toBe('the answer');
  });

  it('falls back to all text when there is no tool call', () => {
    const parts = [text('one'), thinking('hmm'), text('two')];
    expect(answerOf(message(parts))).toBe('one\n\ntwo');
  });

  it('is empty when the run ended on a tool call', () => {
    expect(answerOf(message([text('narration'), tool('a')]))).toBe('');
  });
});

describe('textOf', () => {
  it('includes narration so editing a user turn sees everything', () => {
    expect(textOf(message([text('a'), tool('x'), text('b')]))).toBe('a\n\nb');
  });
});

describe('formatDuration', () => {
  it('rounds up to at least one second', () => {
    expect(formatDuration(0)).toBe('1s');
    expect(formatDuration(1400)).toBe('1s');
  });

  it('renders minutes with and without seconds', () => {
    expect(formatDuration(65_000)).toBe('1m 5s');
    expect(formatDuration(120_000)).toBe('2m');
  });
});
