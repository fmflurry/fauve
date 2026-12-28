export type PastedImage = {
  readonly base64: string;
  readonly preview: string;
};

const boxes = [1400, 1100, 800] as const;
const maxBase64 = 5_000_000;

export async function readPastedImage(file: File): Promise<PastedImage | null> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const tries = [
      ...boxes.filter((box) => box < longest),
      ...(longest <= boxes[0] ? [longest] : []),
    ].sort((a, b) => b - a);
    for (const box of tries) {
      const image = drawn(bitmap, box);
      if (image !== null) {
        return image;
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}

function drawn(bitmap: ImageBitmap, box: number): PastedImage | null {
  const scale = Math.min(1, box / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (context === null) {
    return null;
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/png');
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) {
    return null;
  }
  const base64 = dataUrl.slice(prefix.length);
  if (base64.length === 0 || base64.length > maxBase64) {
    return null;
  }
  return { base64, preview: dataUrl };
}
