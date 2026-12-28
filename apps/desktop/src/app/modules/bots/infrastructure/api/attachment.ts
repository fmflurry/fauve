import type { MessageAttachment } from '@fauve/shared';

export function attachmentUrl(
  baseUrl: string,
  attachment: Pick<MessageAttachment, 'id' | 'token'>,
): string {
  const base = baseUrl.replace(/\/+$/, '');
  return `${base}/v1/attachments/${encodeURIComponent(attachment.id)}?token=${encodeURIComponent(
    attachment.token,
  )}`;
}

export function attachmentDownloadUrl(
  baseUrl: string,
  attachment: Pick<MessageAttachment, 'id' | 'token'>,
): string {
  return `${attachmentUrl(baseUrl, attachment)}&download=1`;
}

export async function loadAttachment(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Blob | null> {
  const response = await fetchImpl(url);
  return response.ok ? response.blob() : null;
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }, 10_000);
}
