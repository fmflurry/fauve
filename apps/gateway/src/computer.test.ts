import { describe, expect, it } from 'vitest';
import {
  canUseComputer,
  createMemoryComputerDriver,
  decodeScreenshotPng,
  samplePng,
} from './computer.js';

describe('computer driver', () => {
  it('accepts a real png and rejects anything else', () => {
    expect(decodeScreenshotPng(samplePng.toString('base64'))?.equals(samplePng)).toBe(true);
    expect(decodeScreenshotPng('not a png')).toBeNull();
    expect(decodeScreenshotPng(Buffer.from('hello').toString('base64'))).toBeNull();
    expect(canUseComputer('darwin')).toBe(true);
    expect(canUseComputer('linux')).toBe(true);
    expect(canUseComputer('host')).toBe(true);
    expect(canUseComputer('ios')).toBe(false);
  });

  it('records pointer actions and returns a png', async () => {
    const driver = createMemoryComputerDriver();
    const shot = await driver.perform({ kind: 'mouse_move', x: 3, y: 4 });
    expect(shot.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(driver.calls).toEqual([{ kind: 'mouse_move', x: 3, y: 4 }]);
  });
});
