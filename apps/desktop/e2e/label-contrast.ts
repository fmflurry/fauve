import type { Locator } from '@playwright/test';

/** WCAG contrast between a button's text color and the surface drawn behind the text. */
export async function labelContrast(button: Locator): Promise<number> {
  const surface = await button.screenshot({
    animations: 'disabled',
    style: 'button, button * { color: transparent !important; }',
  });
  return button.evaluate(async (element, png) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext('2d', { willReadFrequently: true })!;
    const luminance = () => {
      const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map((byte) => {
        const part = byte / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    paint.imageSmoothingQuality = 'high';
    paint.drawImage(image, 0, 0, 1, 1);
    const behind = luminance();
    const { color, opacity } = getComputedStyle(element);
    paint.fillStyle = color;
    paint.globalAlpha = Number(opacity);
    paint.fillRect(0, 0, 1, 1);
    const text = luminance();
    return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
  }, surface.toString('base64'));
}
