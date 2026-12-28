import { attachmentMaxBytes, attachmentNameMaxLength, type OwnerFile } from '@fauve/shared';

export type PickedFile = OwnerFile & { readonly size: number };

export type FileRead =
  | { readonly ok: true; readonly file: PickedFile }
  | { readonly ok: false; readonly reason: 'empty' | 'too_large' };

export const ownerFileMaxBytes = attachmentMaxBytes;

const mimePattern = /^[\w.+-]+\/[\w.+-]+$/;

export function ownerFileName(name: string): string {
  const clean = name
    // eslint-disable-next-line no-control-regex -- strips ASCII control characters from attached file names
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[/\\]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = [...clean].slice(0, attachmentNameMaxLength).join('').trim();
  const fits = cut.length > attachmentNameMaxLength ? cut.slice(0, attachmentNameMaxLength) : cut;
  const whole = fits.replace(/[\uD800-\uDBFF]$/u, '');
  return whole.length === 0 || whole === '.' || whole === '..' ? 'file' : whole;
}

export function ownerFileMime(type: string): string {
  return type.length <= 120 && mimePattern.test(type) ? type : 'application/octet-stream';
}

export async function readOwnerFile(file: File): Promise<FileRead> {
  if (file.size === 0) {
    return { ok: false, reason: 'empty' };
  }
  if (file.size > ownerFileMaxBytes) {
    return { ok: false, reason: 'too_large' };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    ok: true,
    file: {
      name: ownerFileName(file.name),
      mimeType: ownerFileMime(file.type),
      dataBase64: toBase64(bytes),
      size: bytes.length,
    },
  };
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let at = 0; at < bytes.length; at += step) {
    binary += String.fromCharCode(...bytes.subarray(at, at + step));
  }
  return btoa(binary);
}

export function fileSize(bytes: number): string {
  if (bytes < 1000) {
    return `${bytes} B`;
  }
  return bytes < 1_000_000
    ? `${Math.round(bytes / 1000)} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}
