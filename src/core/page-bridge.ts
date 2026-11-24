export interface PageExtractPayload {
  type: 'page';
  url: string;
  title: string;
  html: string;
  text: string;
  chars: number;
  truncated: boolean;
}

export interface SelectionPayload {
  type: 'selection';
  text: string;
}

export interface PageReadyPayload {
  type: 'ready';
  url: string;
  title: string;
  supported: boolean;
}

export type ContentMessage = PageExtractPayload | SelectionPayload | PageReadyPayload;

export type PageCommand = { type: 'extract'; mode: 'article' | 'selection' };

export function tailClip(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(text.length - maxChars), truncated: true };
}

export function headClip(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
}
