import { translate } from '@/core/i18n';
import { invoke } from '@tauri-apps/api/core';
import type { MessageAttachment } from '@fauve/shared';
import { isTauriRuntime } from '@/connection/gateway-connection';
import { copiedFileName, type CopyOutcome } from '@/modules/bots/core/rules/attachment-copy';
import { decodeText } from '@/modules/bots/core/rules/attachment-view';

type CopiedFile = Pick<MessageAttachment, 'name' | 'kind'>;

const noFileClipboard = 'unsupported';

export async function copyAttachment(file: CopiedFile, blob: Blob): Promise<CopyOutcome> {
  if (isTauriRuntime()) {
    try {
      await copyFileInShell(file, blob);
      return 'copied';
    } catch (error: unknown) {
      if (error !== noFileClipboard) {
        return 'failed';
      }
    }
  }
  return copyContent(file, blob);
}

async function copyFileInShell(file: CopiedFile, blob: Blob): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const isText = file.kind === 'file' && decodeText(bytes) !== null;
  await invoke('clipboard_copy_file', bytes, {
    headers: {
      'x-file-name': encodeURIComponent(copiedFileName(file, blob.type, isText)),
      'x-file-kind': file.kind,
    },
  });
}

async function copyContent(file: CopiedFile, blob: Blob): Promise<CopyOutcome> {
  if (typeof ClipboardItem === 'undefined' || typeof navigator.clipboard?.write !== 'function') {
    return 'unsupported';
  }
  let notText = false;
  try {
    const parts = contentParts(file, blob, () => (notText = true));
    for (const part of Object.values(parts)) {
      Promise.resolve(part).catch(() => undefined);
    }
    await navigator.clipboard.write([new ClipboardItem(parts)]);
    return 'copied';
  } catch {
    return notText ? 'unsupported' : 'failed';
  }
}

// Safari only allows a write started inside the click, so every representation that needs the
// bytes read is handed over as a promise.
function contentParts(
  file: CopiedFile,
  blob: Blob,
  refuseBinary: () => void,
): Record<string, Blob | Promise<Blob>> {
  if (file.kind === 'image') {
    return { 'image/png': blob.type === 'image/png' ? blob : pngOf(blob) };
  }
  const text = blob.arrayBuffer().then((buffer) => {
    const decoded = decodeText(new Uint8Array(buffer));
    if (decoded === null) {
      refuseBinary();
      throw new TypeError(translate('The file is not text'));
    }
    return decoded;
  });
  const plain = text.then((source) => new Blob([source], { type: 'text/plain' }));
  return file.kind === 'html'
    ? {
        'text/html': text.then((source) => new Blob([source], { type: 'text/html' })),
        'text/plain': plain,
      }
    : { 'text/plain': plain };
}

async function pngOf(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error(translate('The image could not be drawn'));
    }
    context.drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    bitmap.close();
  }
}
