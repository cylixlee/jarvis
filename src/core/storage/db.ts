import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Attachment, ChatMessage, Conversation, RunRecord } from '../types';

interface JarvisDB extends DBSchema {
  conversations: {
    key: string;
    value: Conversation;
    indexes: { 'by_updated': number };
  };
  messages: {
    key: string;
    value: ChatMessage;
    indexes: { 'by_conversation': [string, number]; 'by_status': string };
  };
  attachments: {
    key: string;
    value: Attachment;
  };
  runs: {
    key: string;
    value: RunRecord;
    indexes: { 'by_status': string };
  };
}

let handle: Promise<IDBPDatabase<JarvisDB>> | null = null;

export function db(): Promise<IDBPDatabase<JarvisDB>> {
  handle ??= openDB<JarvisDB>('jarvis', 1, {
    upgrade(database) {
      const conversations = database.createObjectStore('conversations', { keyPath: 'id' });
      conversations.createIndex('by_updated', 'updatedAt');

      const messages = database.createObjectStore('messages', { keyPath: 'id' });
      messages.createIndex('by_conversation', ['conversationId', 'createdAt']);
      messages.createIndex('by_status', 'status');

      database.createObjectStore('attachments', { keyPath: 'id' });

      const runs = database.createObjectStore('runs', { keyPath: 'id' });
      runs.createIndex('by_status', 'status');
    },
  });
  return handle;
}

export function uid(): string {
  return crypto.randomUUID();
}
