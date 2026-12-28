import {
  attachmentMaxBytes,
  attachmentMaxLabel,
  attachmentNameMaxLength,
  type OwnerFile,
} from '@fauve/shared';

export function ownerFileName(name: string): string {
  // eslint-disable-next-line no-control-regex -- strips ASCII control characters from uploaded file names
  const clean = name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim();
  const cut =
    clean.length > attachmentNameMaxLength ? clean.slice(-attachmentNameMaxLength).trim() : clean;
  return cut.length === 0 || cut === '.' || cut === '..' ? 'file' : cut;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

const tooLarge = `The file is over ${attachmentMaxLabel}.`;

export function ownerFile(name: string, mimeType: string, bytes: Uint8Array): OwnerFile | string {
  if (bytes.length === 0) {
    return 'The file is empty.';
  }
  if (bytes.length > attachmentMaxBytes) {
    return tooLarge;
  }
  const type =
    /^[\w.+-]+\/[\w.+-]+$/.test(mimeType) && mimeType.length <= 120
      ? mimeType
      : 'application/octet-stream';
  return { name: ownerFileName(name), mimeType: type, dataBase64: bytesToBase64(bytes) };
}

export async function readPickedFile(file: File): Promise<OwnerFile | string> {
  if (file.size > attachmentMaxBytes) {
    return tooLarge;
  }
  return ownerFile(file.name, file.type, new Uint8Array(await file.arrayBuffer()));
}

const two = (value: number): string => String(value).padStart(2, '0');

export function screenshotName(date: Date, extension: 'png' | 'jpg'): string {
  return `screenshot-${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(
    date.getHours(),
  )}${two(date.getMinutes())}${two(date.getSeconds())}.${extension}`;
}

export function captureFile(dataUrl: string, date: Date): OwnerFile | string {
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (match === null) {
    return 'Chrome gave no picture of the tab.';
  }
  const [, type = 'image/png', data = ''] = match;
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  return ownerFile(screenshotName(date, type === 'image/png' ? 'png' : 'jpg'), type, bytes);
}

export function fileSize(bytes: number): string {
  if (bytes < 1_000) {
    return `${bytes} B`;
  }
  if (bytes < 1_000_000) {
    return `${Math.round(bytes / 1_000)} kB`;
  }
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function base64Size(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}
