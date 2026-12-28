import { translate } from '@/core/i18n';
import {
  attachmentMaxLabel,
  cardAttachmentKind,
  cardAttachmentMaxBytes,
  cardAttachmentsMax,
  type CardAttachment,
  type MessageAttachment,
} from '@fauve/shared';

export type PickedFile = { readonly name: string; readonly size: number; readonly type: string };

export function filesRoom(kept: number, pending: number): number {
  return Math.max(0, cardAttachmentsMax - kept - pending);
}

export function fileProblem(file: PickedFile): string | null {
  if (file.size === 0) {
    return translate('{0} is empty.', file.name);
  }
  if (file.size > cardAttachmentMaxBytes) {
    return translate('{0} is over {1}.', file.name, attachmentMaxLabel);
  }
  return null;
}

export function acceptFiles<T extends PickedFile>(
  picked: readonly T[],
  room: number,
): { readonly accepted: T[]; readonly problem: string | null } {
  const problems: string[] = [];
  const accepted: T[] = [];
  for (const file of picked) {
    const problem = fileProblem(file);
    if (problem !== null) {
      problems.push(problem);
    } else if (accepted.length < room) {
      accepted.push(file);
    } else {
      problems.push(translate('A card holds {0} files at most.', cardAttachmentsMax));
      break;
    }
  }
  return { accepted, problem: problems.length === 0 ? null : problems.join(' ') };
}

export function fileSizeLabel(bytes: number): string {
  if (bytes < 1000) {
    return `${bytes} B`;
  }
  if (bytes < 1_000_000) {
    return `${Math.round(bytes / 1000)} KB`;
  }
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function tileFiles(
  attachments: readonly CardAttachment[],
): { readonly images: CardAttachment[]; readonly label: string } | null {
  if (attachments.length === 0) {
    return null;
  }
  const images = attachments.filter((file) => cardAttachmentKind(file.mime) === 'image');
  const count = attachments.length;
  return {
    images: images.slice(0, 3),
    label: `${count} ${count === 1 ? 'attachment' : 'attachments'}`,
  };
}

export function viewedFile(file: CardAttachment): MessageAttachment {
  return {
    id: file.id,
    token: file.token,
    name: file.name,
    kind: cardAttachmentKind(file.mime),
    size: file.size,
  };
}
