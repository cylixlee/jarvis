import { describe, expect, it } from 'vitest';
import { startupConversation } from './startup';

const conversations = [{ id: 'a' }, { id: 'b' }];

describe('startupConversation', () => {
  it('opens the most recent conversation when nothing was stored', () => {
    expect(startupConversation(conversations, null)).toEqual({ id: 'a' });
  });

  it('reopens the remembered conversation', () => {
    expect(startupConversation(conversations, { activeConversationId: 'b' })).toEqual({ id: 'b' });
  });

  it('leaves the panel empty when the remembered state is a new chat', () => {
    expect(startupConversation(conversations, { activeConversationId: null })).toBeUndefined();
  });

  it('falls back to the most recent conversation when the remembered one is gone', () => {
    expect(startupConversation(conversations, { activeConversationId: 'deleted' })).toEqual({
      id: 'a',
    });
  });

  it('handles an empty history', () => {
    expect(startupConversation([], { activeConversationId: 'a' })).toBeUndefined();
    expect(startupConversation([], null)).toBeUndefined();
    expect(startupConversation([], { activeConversationId: null })).toBeUndefined();
  });
});
