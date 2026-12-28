import { describe, expect, it } from 'vitest';
import {
  pictureFile,
  pictureFileId,
  pictureName,
  pictureScreenshotId,
} from '@/modules/bots/core/rules/message-picture';

const shot = 'eeeeeeee-ffff-4000-8111-222222222222';

describe('message picture', () => {
  it('names a photo the owner sent and a golem screenshot as the chat does', () => {
    expect(pictureName('user')).toBe('Image from the owner');
    expect(pictureName('assistant')).toBe('Screenshot from this device');
  });

  it('opens as an image file with no token, under an id no attachment has', () => {
    expect(pictureFile(shot, 'user', 4)).toEqual({
      id: `picture:${shot}`,
      token: '',
      name: 'Image from the owner',
      kind: 'image',
      size: 4,
    });
  });

  it('finds the screenshot behind its own ids only', () => {
    expect(pictureScreenshotId(pictureFileId(shot))).toBe(shot);
    expect(pictureScreenshotId(shot)).toBeNull();
    expect(pictureScreenshotId('picture:')).toBeNull();
  });
});
