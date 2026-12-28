import { attachmentVideoMime, type MessageAttachment } from '@fauve/shared';
import { attachmentAudioType } from './attachment-audio';

export function attachmentVideoType(file: Pick<MessageAttachment, 'kind' | 'name'>): string | null {
  return file.kind === 'file' ? attachmentVideoMime(file.name) : null;
}

export function shownAttachmentBlob(
  file: Pick<MessageAttachment, 'kind' | 'name'>,
  blob: Blob,
): Blob {
  const type = attachmentVideoType(file) ?? attachmentAudioType(file);
  return type === null || blob.type === type ? blob : new Blob([blob], { type });
}
