import { invoke } from '@tauri-apps/api/core';
import type { MessageAttachment } from '@fauve/shared';
import { copiedFileName } from '@/modules/bots/core/rules/attachment-copy';
import type { OpenOutcome } from '@/modules/bots/core/rules/attachment-open';
import { decodeText } from '@/modules/bots/core/rules/attachment-view';

type OpenedFile = Pick<MessageAttachment, 'name' | 'kind'>;

const refused = 'refused';

export async function openInDefaultApp(
  file: OpenedFile,
  blob: Blob,
  action: 'open' | 'reveal',
): Promise<OpenOutcome> {
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const isText = file.kind === 'file' && decodeText(bytes) !== null;
    await invoke('attachment_open', bytes, {
      headers: {
        'x-file-name': encodeURIComponent(copiedFileName(file, blob.type, isText)),
        'x-open-action': action,
      },
    });
    return 'opened';
  } catch (error: unknown) {
    return error === refused ? 'refused' : 'failed';
  }
}

export function openInNewTab(
  url: string,
  openImpl: typeof window.open = window.open.bind(window),
): void {
  openImpl(url, '_blank', 'noopener,noreferrer');
}
