import type { Attachment, ChatMessage, Conversation, RunRecord } from '../types';
import { plain } from '../plain';
import { db, uid } from './db';

export interface NewConversation {
  providerConfigId: string;
  modelId: string;
  systemPrompt?: string;
  params?: Conversation['params'];
}

export async function listConversations(): Promise<Conversation[]> {
  const database = await db();
  const all = await database.getAllFromIndex('conversations', 'by_updated');
  return all.reverse();
}

export async function getConversation(id: string): Promise<Conversation | undefined> {
  return (await db()).get('conversations', id);
}

export async function createConversation(init: NewConversation): Promise<Conversation> {
  const now = Date.now();
  const conversation: Conversation = {
    id: uid(),
    title: '',
    createdAt: now,
    updatedAt: now,
    providerConfigId: init.providerConfigId,
    modelId: init.modelId,
    systemPrompt: init.systemPrompt,
    params: init.params ?? {},
    messageCount: 0,
    preview: '',
  };
  await (await db()).put('conversations', plain(conversation));
  return conversation;
}

export async function patchConversation(id: string, patch: Partial<Conversation>): Promise<void> {
  const database = await db();
  const current = await database.get('conversations', id);
  if (!current) return;
  await database.put('conversations', plain({ ...current, ...patch }));
}

export async function deleteConversation(id: string): Promise<void> {
  const database = await db();
  const tx = database.transaction(['conversations', 'messages', 'attachments'], 'readwrite');
  await tx.objectStore('conversations').delete(id);

  const messages = tx.objectStore('messages');
  const keys = await messages.index('by_conversation').getAllKeys(
    IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]),
  );
  for (const key of keys) await messages.delete(key);

  const attachments = tx.objectStore('attachments');
  const attachmentKeys = await attachments.getAllKeys();
  for (const key of attachmentKeys) {
    const attachment = await attachments.get(key);
    if (attachment?.conversationId === id) await attachments.delete(key);
  }

  await tx.done;
}

export async function listMessages(conversationId: string): Promise<ChatMessage[]> {
  return (await db()).getAllFromIndex(
    'messages',
    'by_conversation',
    IDBKeyRange.bound([conversationId, 0], [conversationId, Number.MAX_SAFE_INTEGER]),
  );
}

export async function getMessage(id: string): Promise<ChatMessage | undefined> {
  return (await db()).get('messages', id);
}

export async function putMessage(message: ChatMessage): Promise<void> {
  await (await db()).put('messages', plain(message));
}

export async function deleteMessage(id: string): Promise<void> {
  await (await db()).delete('messages', id);
}

/** Walk from a leaf up to the root and return the ordered branch. */
export async function pathTo(conversationId: string, leafId: string | undefined): Promise<ChatMessage[]> {
  if (!leafId) return [];
  const all = await listMessages(conversationId);
  const byId = new Map(all.map((message) => [message.id, message]));
  const branch: ChatMessage[] = [];
  let cursor = byId.get(leafId);
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    branch.push(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return branch.reverse();
}

export async function childrenOf(conversationId: string, parentId: string | null): Promise<ChatMessage[]> {
  const all = await listMessages(conversationId);
  return all.filter((message) => message.parentId === parentId).sort((a, b) => a.createdAt - b.createdAt);
}

/** Follow the most recent child until the branch ends. */
export async function deepestLeaf(conversationId: string, startId: string): Promise<string> {
  const all = await listMessages(conversationId);
  const byParent = new Map<string | null, ChatMessage[]>();
  for (const message of all) {
    const siblings = byParent.get(message.parentId) ?? [];
    siblings.push(message);
    byParent.set(message.parentId, siblings);
  }
  let cursor = startId;
  for (;;) {
    const children = (byParent.get(cursor) ?? []).sort((a, b) => a.createdAt - b.createdAt);
    const next = children[children.length - 1];
    if (!next) return cursor;
    cursor = next.id;
  }
}

export async function putAttachment(attachment: Attachment): Promise<void> {
  await (await db()).put('attachments', {
    id: attachment.id,
    conversationId: attachment.conversationId,
    mime: attachment.mime,
    name: attachment.name,
    blob: attachment.blob,
    createdAt: attachment.createdAt,
  });
}

export async function getAttachment(id: string): Promise<Attachment | undefined> {
  return (await db()).get('attachments', id);
}

export async function startRun(record: RunRecord): Promise<void> {
  await (await db()).put('runs', record);
}

export async function finishRun(id: string, status: RunRecord['status']): Promise<void> {
  const database = await db();
  const run = await database.get('runs', id);
  if (!run) return;
  await database.put('runs', { ...run, status, finishedAt: Date.now() });
}

/** Called on engine boot: anything still marked running lost its stream. */
export async function reconcileInterruptedRuns(): Promise<string[]> {
  const database = await db();
  const running = await database.getAllFromIndex('runs', 'by_status', 'running');
  const touched: string[] = [];
  for (const run of running) {
    await database.put('runs', { ...run, status: 'error', finishedAt: Date.now() });
    const message = await database.get('messages', run.messageId);
    if (message && (message.status === 'streaming' || message.status === 'pending')) {
      await database.put('messages', { ...message, status: 'interrupted' });
      touched.push(message.conversationId);
    }
  }
  return touched;
}
