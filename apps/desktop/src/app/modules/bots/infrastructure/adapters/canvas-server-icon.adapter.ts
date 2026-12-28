import { Injectable } from '@angular/core';
import { serverIconMaxLength, serverIconPattern } from '@fauve/shared';
import { ServerIconImagePort } from '@/modules/bots/core/ports/server-icon-image.port';

export const serverIconSize = 128;
export const serverIconSourceMaxBytes = 20 * 1024 * 1024;

const encodings: readonly (readonly [type: string, quality: number])[] = [
  ['image/webp', 0.85],
  ['image/jpeg', 0.85],
  ['image/jpeg', 0.7],
  ['image/jpeg', 0.5],
];

export type SourceSquare = { readonly x: number; readonly y: number; readonly side: number };

export function centerSquare(width: number, height: number): SourceSquare {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, side };
}

export function firstFitting(encode: (type: string, quality: number) => string): string | null {
  for (const [type, quality] of encodings) {
    const dataUrl = encode(type, quality);
    if (dataUrl.length <= serverIconMaxLength && serverIconPattern.test(dataUrl)) {
      return dataUrl;
    }
  }
  return null;
}

@Injectable()
export class CanvasServerIconAdapter extends ServerIconImagePort {
  async shrink(file: Blob): Promise<string | null> {
    if (file.size > serverIconSourceMaxBytes) {
      return null;
    }
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      return null;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = serverIconSize;
      canvas.height = serverIconSize;
      const context = canvas.getContext('2d');
      if (context === null) {
        return null;
      }
      const { x, y, side } = centerSquare(bitmap.width, bitmap.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, x, y, side, side, 0, 0, serverIconSize, serverIconSize);
      return firstFitting((type, quality) => canvas.toDataURL(type, quality));
    } finally {
      bitmap.close();
    }
  }
}
