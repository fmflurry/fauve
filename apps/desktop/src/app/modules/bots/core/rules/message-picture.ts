import { translate } from '@/core/i18n';
import type { MessageAttachment } from '@fauve/shared';

const picturePrefix = 'picture:';

export function pictureName(role: string): string {
  return role === 'user'
    ? translate('Image from the owner')
    : translate('Screenshot from this device');
}

export function pictureFileId(screenshotId: string): string {
  return `${picturePrefix}${screenshotId}`;
}

export function pictureScreenshotId(fileId: string): string | null {
  return fileId.startsWith(picturePrefix) ? fileId.slice(picturePrefix.length) || null : null;
}

export function pictureFile(screenshotId: string, role: string, size: number): MessageAttachment {
  return {
    id: pictureFileId(screenshotId),
    token: '',
    name: pictureName(role),
    kind: 'image',
    size,
  };
}
