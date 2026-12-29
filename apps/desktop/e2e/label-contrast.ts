import type { Locator } from '@playwright/test';

// A reply can scroll the transcript between Playwright computing the crop and
// capturing it. Discard only moved crops, before measuring any contrast.
async function buttonSurface(button: Locator) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await button.boundingBox();
    const surface = await button.screenshot({
      animations: 'disabled',
      style: 'button, button * { color: transparent !important; }',
    });
    const after = await button.boundingBox();
    if (
      before &&
      after &&
      before.x === after.x &&
      before.y === after.y &&
      before.width === after.width &&
      before.height === after.height
    ) {
      return surface;
    }
  }
  throw new Error('Button moved during every contrast capture');
}

/** WCAG contrast between a button's text color and the surface drawn behind the text. */
export async function labelContrast(button: Locator): Promise<number> {
  const surface = await buttonSurface(button);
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
