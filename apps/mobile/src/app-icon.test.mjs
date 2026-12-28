import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readIconPng, squircleAlpha } from '../../../scripts/render-app-icon.mjs';

const previewPath = join(import.meta.dirname, '../../../assets/brand/icon-1024.png');
const adaptivePath = join(import.meta.dirname, '../assets/adaptive-icon.png');

describe('app icon squircle', () => {
  it('fills the middle of each side and leaves the corner open', () => {
    expect(squircleAlpha(0, 0, 824)).toBe(0);
    expect(squircleAlpha(412, 412, 824)).toBe(1);
    expect(squircleAlpha(0, 412, 824)).toBe(1);
  });

  it('keeps the preview transparent outside the shape, with the shadow in the padding', () => {
    const image = readIconPng(readFileSync(previewPath));
    expect(image.width).toBe(1024);
    expect(image.height).toBe(1024);
    expect(alphaAt(image, 0, 0)).toBe(0);
    expect(alphaAt(image, 1023, 1023)).toBe(0);
    expect(alphaAt(image, 100, 100)).toBeLessThan(8);
    expect(alphaAt(image, 512, 512)).toBe(255);
    expect(alphaAt(image, 100, 512)).toBe(255);
    const shadow = alphaAt(image, 512, 964);
    expect(shadow).toBeGreaterThan(10);
    expect(shadow).toBeLessThan(200);
    expect(countWarm(image)).toBeGreaterThan(30);
    expect(readFileSync(previewPath).equals(readFileSync(adaptivePath))).toBe(false);
  });

  it('keeps the adaptive plate opaque and dark in the corners', () => {
    const image = readIconPng(readFileSync(adaptivePath));
    const corner = channelsAt(image, 0, 0);
    const edge = channelsAt(image, 0, 512);
    expect(corner[3]).toBe(255);
    expect(Math.abs(corner[0] - edge[0])).toBeLessThan(24);
    expect(Math.abs(corner[1] - edge[1])).toBeLessThan(24);
    expect(Math.abs(corner[2] - edge[2])).toBeLessThan(24);
  });
});

function alphaAt(image, x, y) {
  return channelsAt(image, x, y)[3];
}

function countWarm(image) {
  let count = 0;
  for (let y = 180; y < 860; y += 3) {
    for (let x = 180; x < 860; x += 3) {
      const [red, green, blue, alpha] = channelsAt(image, x, y);
      if (alpha > 200 && red > 190 && red > green + 35 && green > blue && blue < 120) {
        count += 1;
      }
    }
  }
  return count;
}

function channelsAt(image, x, y) {
  const index = (y * image.width + x) * 4;
  return [image.data[index], image.data[index + 1], image.data[index + 2], image.data[index + 3]];
}
