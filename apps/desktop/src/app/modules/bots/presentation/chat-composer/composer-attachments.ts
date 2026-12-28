import { translate } from '@/core/i18n';
import {
  attachmentMaxBytes,
  attachmentMaxLabel,
  attachmentNameMaxLength,
  base64Bytes,
  ownerAttachmentMaxPerMessage,
  type OwnerFile,
} from '@fauve/shared';

import type { ComposerAttachment } from '@/modules/bots/core/models/composer-draft.model';
export type { ComposerAttachment } from '@/modules/bots/core/models/composer-draft.model';

export function attachmentRefusal(
  waiting: readonly ComposerAttachment[],
  size: number,
): string | null {
  if (waiting.length >= ownerAttachmentMaxPerMessage) {
    return translate(
      'A message carries at most {0} photos or files.',
      ownerAttachmentMaxPerMessage,
    );
  }
  const total = waiting.reduce((sum, item) => sum + item.size, 0);
  return total + size > attachmentMaxBytes
    ? translate('The photos and files of one message go up to {0} in all.', attachmentMaxLabel)
    : null;
}

export function photoName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]*$/u, '').trim();
  return stem.length === 0 ? 'image.png' : `${stem}.png`;
}

export function uniqueNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    let unique = name;
    for (let n = 2; taken.has(unique.toLowerCase()); n += 1) {
      const dot = name.lastIndexOf('.');
      const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
      const suffix = ` (${n})${ext}`;
      unique = `${stem.slice(0, Math.max(1, attachmentNameMaxLength - suffix.length))}${suffix}`;
    }
    taken.add(unique.toLowerCase());
    return unique;
  });
}

export function ownerFilesOf(waiting: readonly ComposerAttachment[]): OwnerFile[] {
  const names = uniqueNames(waiting.map((item) => item.name));
  return waiting.map((item, index) => ({
    name: names[index] ?? item.name,
    mimeType: item.mimeType,
    dataBase64: item.dataBase64,
  }));
}

export function photoBytes(base64: string): number {
  return base64Bytes(base64);
}

export function transferFiles(data: DataTransfer | null | undefined): File[] {
  const fromItems = [...(data?.items ?? [])]
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  return fromItems.length > 0 ? fromItems : [...(data?.files ?? [])];
}
