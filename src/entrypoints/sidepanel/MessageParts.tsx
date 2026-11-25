import { Show, createResource } from 'solid-js';
import { FileText } from 'lucide-solid';
import type { ImagePart, PagePart } from '@/core/types';
import { getAttachment } from '@/core/storage/repos';
import { formatNumber, t } from '@/i18n';

/** The non-text parts that sit inside a user bubble. */

export function ImageThumb(props: { part: ImagePart }) {
  const [url] = createResource(
    () => props.part.attachmentId,
    async (id) => {
      const attachment = await getAttachment(id);
      return attachment ? URL.createObjectURL(attachment.blob) : null;
    },
  );
  return (
    <Show when={url()}>
      <img
        src={url() ?? ''}
        alt={props.part.name ?? 'image'}
        class="max-h-40 max-w-full rounded-lg border border-[var(--border)]"
      />
    </Show>
  );
}

export function PageChip(props: { part: PagePart }) {
  return (
    <div class="mb-1 flex min-w-0 items-center gap-1 text-[11px] text-[var(--muted)]">
      <span class="chip">
        <FileText size={12} />
        <span title={props.part.url}>{props.part.title}</span>
      </span>
      <span class="shrink-0 whitespace-nowrap">
        {t('chat.pageChars', { chars: formatNumber(props.part.chars) })}
        {props.part.truncated ? ` · ${t('chat.pageTruncated')}` : ''}
      </span>
    </div>
  );
}
