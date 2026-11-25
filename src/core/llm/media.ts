import type { ImageContent } from '@earendil-works/pi-ai';

/** Conversion between stored attachments and the pi-ai image blocks. */

export const TOOL_RESULT_CHARS = 6_000;

export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read attachment'));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(data: string, mime: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

export function toolResultText(result: { content?: unknown }): string {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter(
      (block): block is { type: 'text'; text: string } =>
        Boolean(block) && (block as { type?: string }).type === 'text',
    )
    .map((block) => block.text)
    .join('\n');
  return text.length > TOOL_RESULT_CHARS ? `${text.slice(0, TOOL_RESULT_CHARS)}\n…` : text;
}

export function toolResultImage(result: { content?: unknown }): ImageContent | undefined {
  const content = Array.isArray(result.content) ? result.content : [];
  return content.find(
    (block): block is ImageContent =>
      Boolean(block) && (block as { type?: string }).type === 'image',
  );
}
