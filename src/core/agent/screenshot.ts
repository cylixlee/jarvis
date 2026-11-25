import { browser } from 'wxt/browser';
import { sendToPage, type ToolReply } from './tab-session';

/** Viewport capture plus OffscreenCanvas cropping (the SW has no DOM). */

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image'));
    reader.readAsDataURL(blob);
  });
}

async function crop(
  blob: Blob,
  box: { x: number; y: number; width: number; height: number; dpr: number },
): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const dpr = box.dpr || 1;
  const width = Math.max(1, Math.min(bitmap.width - Math.max(0, box.x * dpr), box.width * dpr));
  const height = Math.max(1, Math.min(bitmap.height - Math.max(0, box.y * dpr), box.height * dpr));
  const canvas = new OffscreenCanvas(Math.round(width), Math.round(height));
  const context = canvas.getContext('2d');
  if (!context) return blob;
  context.drawImage(
    bitmap,
    Math.max(0, Math.round(box.x * dpr)),
    Math.max(0, Math.round(box.y * dpr)),
    Math.round(width),
    Math.round(height),
    0,
    0,
    Math.round(width),
    Math.round(height),
  );
  return canvas.convertToBlob({ type: 'image/png' });
}

async function convert(blob: Blob, format: string, quality?: number): Promise<Blob> {
  if (typeof OffscreenCanvas === 'undefined') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) return blob;
  context.drawImage(bitmap, 0, 0);
  return canvas.convertToBlob({
    type: `image/${format}`,
    ...(quality !== undefined ? { quality: quality / 100 } : {}),
  });
}

export async function captureScreenshot(
  tabId: number,
  options: { uid?: string; format?: string; quality?: number },
): Promise<ToolReply> {
  const tab = await browser.tabs.update(tabId, { active: true });
  if (!tab) throw new Error(`Tab ${tabId} is gone.`);
  if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
  await new Promise((resolve) => setTimeout(resolve, 250));

  const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  if (!dataUrl) throw new Error('The browser refused to capture the tab.');

  let blob = await (await fetch(dataUrl)).blob();

  if (options.uid) {
    const rect = (await sendToPage(tabId, 'rect', { uid: options.uid })) as
      | { ok: boolean; text?: string; error?: string }
      | undefined;
    if (!rect?.ok || !rect.text) throw new Error(rect?.error ?? 'Could not locate the element.');
    const box = JSON.parse(rect.text) as {
      x: number;
      y: number;
      width: number;
      height: number;
      dpr: number;
    };
    blob = await crop(blob, box);
  }

  const format = options.format ?? 'png';
  if (format !== 'png' || options.quality !== undefined) {
    blob = await convert(blob, format, options.quality);
  }

  return {
    ok: true,
    text: options.uid
      ? `Took a screenshot of node with uid "${options.uid}".`
      : "Took a screenshot of the current page's viewport.",
    image: { data: await blobToBase64(blob), mime: `image/${format}` },
  };
}
