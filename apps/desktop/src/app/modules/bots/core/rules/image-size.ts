import type { ImageSize } from '@/core/preferences';

export type ShownImageSize = Exclude<ImageSize, 'hidden'>;

export function chosenImageSize(
  picked: ReadonlyMap<string, ImageSize>,
  key: string,
  preferred: ImageSize,
): ImageSize {
  return picked.get(key) ?? preferred;
}

export function shownImageSize(preferred: ImageSize): ShownImageSize {
  return preferred === 'hidden' ? 'small' : preferred;
}

export function toggledImageSize(size: ShownImageSize): ShownImageSize {
  return size === 'small' ? 'full' : 'small';
}
