import { cardAttachmentMaxBytes } from '@fauve/shared';

export type PendingCardFile = {
  readonly key: string;
  readonly file: File;
  readonly preview: string | null;
};

const webImages = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);
const photoBox = 2048;
let nextKey = 0;

export async function prepareCardFile(file: File): Promise<File> {
  const picture = file.type.startsWith('image/');
  const fits = webImages.has(file.type) && file.size <= cardAttachmentMaxBytes;
  if (!picture || fits || typeof createImageBitmap !== 'function') {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const scale = Math.min(1, photoBox / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (context === null) {
        return file;
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.85),
      );
      if (blob === null) {
        return file;
      }
      const name = `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`;
      return new File([blob], name, { type: 'image/jpeg' });
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}

const extensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

export function pastedFileName(file: File, now: Date = new Date()): string {
  const name = file.name.trim();
  const made = /^image\.[a-z0-9]+$/i.test(name) && file.type.startsWith('image/');
  if (name.length > 0 && !made) {
    return name;
  }
  const stamp = now
    .toISOString()
    .replace(/\.\d+Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '-');
  const extension = extensions[file.type] ?? (file.type.startsWith('image/') ? 'png' : 'bin');
  const kind = file.type.startsWith('image/') ? 'image' : 'file';
  return `pasted-${kind}-${stamp}.${extension}`;
}

export function clipboardCardFiles(event: ClipboardEvent, now: Date = new Date()): File[] {
  const data = event.clipboardData;
  if (data === null || data === undefined) {
    return [];
  }
  const fromItems = [...(data.items ?? [])]
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  const found = fromItems.length > 0 ? fromItems : [...(data.files ?? [])];
  return found.map((file) => {
    const name = pastedFileName(file, now);
    return name === file.name ? file : new File([file], name, { type: file.type });
  });
}

export function takePastedFiles(event: ClipboardEvent): Promise<File[]> | null {
  const files = clipboardCardFiles(event);
  if (files.length === 0) {
    return null;
  }
  event.preventDefault();
  return Promise.all(files.map(prepareCardFile));
}

export function pendingFile(file: File): PendingCardFile {
  const preview =
    webImages.has(file.type) && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : null;
  nextKey += 1;
  return { key: `pending-${nextKey}`, file, preview };
}

export function releasePending(files: readonly PendingCardFile[]): void {
  for (const entry of files) {
    if (entry.preview !== null && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(entry.preview);
    }
  }
}
