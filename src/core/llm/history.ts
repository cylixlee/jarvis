import type {
  Api,
  AssistantMessage,
  ImageContent,
  Message,
  Model,
  TextContent,
  ToolCall,
  ToolResultMessage,
  UserMessage,
} from '@earendil-works/pi-ai';
import type { ChatMessage, ImagePart, PagePart, Part, ToolPart } from '../types';
import * as repo from '../storage/repos';
import { pageToPrompt } from './protocol';
import { blobToBase64 } from './media';

/** Stored messages → the canonical pi-ai transcript. */

function emptyCost() {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}

export function textOfContent(content: AssistantMessage['content']): string {
  return content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

function assistantShell(
  content: AssistantMessage['content'],
  model: Model<Api>,
  timestamp: number,
): AssistantMessage {
  return {
    role: 'assistant',
    content,
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: emptyCost(),
    },
    stopReason: 'stop',
    timestamp,
  };
}

async function userToApi(message: ChatMessage): Promise<UserMessage> {
  const page = message.parts.find((part): part is PagePart => part.type === 'page');
  const text = message.parts
    .filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n');

  let content = text;
  if (page) {
    const pageBlock = pageToPrompt({
      url: page.url,
      title: page.title,
      text: page.text,
      truncated: page.truncated,
      chars: page.chars,
    });
    content = content ? `${pageBlock}\n\n${content}` : pageBlock;
  }

  const imageParts = message.parts.filter((part): part is ImagePart => part.type === 'image');
  const images: ImageContent[] = [];
  for (const image of imageParts) {
    const attachment = await repo.getAttachment(image.attachmentId);
    if (!attachment) continue;
    images.push({ type: 'image', data: await blobToBase64(attachment.blob), mimeType: attachment.mime });
  }

  if (images.length > 0) {
    const blocks: (TextContent | ImageContent)[] = [];
    if (content.trim()) blocks.push({ type: 'text', text: content });
    blocks.push(...images);
    return { role: 'user', content: blocks, timestamp: message.createdAt };
  }
  return { role: 'user', content, timestamp: message.createdAt };
}

/**
 * Our storage keeps one assistant row per run, interleaving text, thinking and
 * tool calls. The model needs the canonical turn shape, so the row is expanded
 * back into assistant messages + tool results.
 */
async function assistantToApi(message: ChatMessage, model: Model<Api>): Promise<Message[]> {
  const out: Message[] = [];
  let blocks: (TextContent | { type: 'thinking'; thinking: string } | ToolCall)[] = [];
  const partArgs = (part: ToolPart) => part.args as unknown as ToolCall['arguments'];

  const flush = () => {
    if (blocks.length === 0) return;
    const last = blocks[blocks.length - 1];
    out.push({
      ...assistantShell(blocks, model, message.createdAt),
      stopReason: last?.type === 'toolCall' ? 'toolUse' : 'stop',
    });
    blocks = [];
  };

  for (const part of message.parts) {
    if (part.type === 'text') {
      if (part.text.trim()) blocks.push({ type: 'text', text: part.text });
    } else if (part.type === 'thinking') {
      if (part.text.trim()) blocks.push({ type: 'thinking', thinking: part.text });
    } else if (part.type === 'tool') {
      blocks.push({ type: 'toolCall', id: part.callId, name: part.name, arguments: partArgs(part) });
      flush();
      const content: ToolResultMessage['content'] = [
        { type: 'text', text: part.result?.trim() || part.status },
      ];
      if (part.attachmentId) {
        const attachment = await repo.getAttachment(part.attachmentId);
        if (attachment) {
          content.push({
            type: 'image',
            data: await blobToBase64(attachment.blob),
            mimeType: attachment.mime,
          });
        }
      }
      out.push({
        role: 'toolResult',
        toolCallId: part.callId,
        toolName: part.name,
        content,
        isError: part.status === 'error',
        timestamp: message.createdAt,
      });
    }
  }
  flush();
  return out;
}

export async function toApiMessages(branch: ChatMessage[], model: Model<Api>): Promise<Message[]> {
  const messages: Message[] = [];
  for (const message of branch) {
    if (message.status === 'pending' || message.status === 'streaming') continue;
    if (message.role === 'user') {
      messages.push(await userToApi(message));
    } else {
      messages.push(...(await assistantToApi(message, model)));
    }
  }
  return messages;
}
