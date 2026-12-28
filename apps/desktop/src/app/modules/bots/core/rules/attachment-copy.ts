import { translate } from '@/core/i18n';
import { attachmentFileExtension, attachmentFileMime, type MessageAttachment } from '@fauve/shared';
import { nameExtension } from '@/modules/bots/core/rules/attachment-view';

export type CopyOutcome = 'copied' | 'unsupported' | 'failed';

const imageExtensions: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
};
const imageNameEndings: ReadonlySet<string> = new Set([...Object.values(imageExtensions), 'jpeg']);
const pageNameEndings: ReadonlySet<string> = new Set(['html', 'htm']);

export function copiedFileName(
  file: Pick<MessageAttachment, 'name' | 'kind'>,
  mime: string,
  isText: boolean,
): string {
  const ending = nameExtension(file.name);
  const extension =
    file.kind === 'image'
      ? ending !== undefined && imageNameEndings.has(ending)
        ? undefined
        : imageExtensions[mime]
      : file.kind === 'html'
        ? ending !== undefined && pageNameEndings.has(ending)
          ? undefined
          : 'html'
        : plainFileExtension(file.name, mime, isText, ending);
  return extension === undefined ? file.name : `${file.name.trim()}.${extension}`;
}

function plainFileExtension(
  name: string,
  mime: string,
  isText: boolean,
  ending: string | undefined,
): string | undefined {
  const typed = attachmentFileExtension(mime);
  if (typed !== null) {
    const base = mime.split(';')[0]?.trim().toLowerCase();
    return attachmentFileMime(name) === base ? undefined : typed;
  }
  return ending === undefined && isText ? 'txt' : undefined;
}

export function copyLabel(outcome: CopyOutcome | null): string {
  switch (outcome) {
    case 'copied':
      return translate('Copied');
    case 'unsupported':
      return translate('Can’t copy');
    case 'failed':
      return translate('Copy failed');
    case null:
      return translate('Copy');
  }
}

export function copyHint(outcome: CopyOutcome | null): string | null {
  switch (outcome) {
    case 'unsupported':
      return translate('This file cannot be copied here. Download it instead.');
    case 'failed':
      return translate('The copy did not work. Try again, or download the file.');
    default:
      return null;
  }
}
