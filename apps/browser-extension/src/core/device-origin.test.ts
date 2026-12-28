import { describe, expect, it } from 'vitest';
import { extensionDevice } from './device-origin';

describe('the device the side panel sends from (ADR 0245)', () => {
  it('names the browser and the OS, and never a computer', () => {
    expect(
      extensionDevice(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
      ),
    ).toEqual({
      kind: 'extension',
      name: 'Fauve extension in Chrome on macOS',
      os: 'macOS',
      computerId: null,
    });
    expect(
      extensionDevice('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'),
    ).toMatchObject({ name: 'Fauve extension in Firefox on Linux', os: 'Linux' });
  });
});
