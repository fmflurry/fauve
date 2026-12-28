import { describe, expect, it } from 'vitest';
import {
  browserChannels,
  pickBrowser,
  plainHints,
  plainUserAgent,
  type ClientHints,
} from './browser-identity.js';

const hints = (brand: string): ClientHints => ({
  platform: 'macOS',
  platformVersion: '27.2.1',
  architecture: 'arm',
  model: '',
  mobile: false,
  bitness: '64',
  wow64: false,
  fullVersion: '145.0.7632.6',
  brands: [
    { brand: 'Not:A-Brand', version: '99' },
    { brand, version: '145' },
    { brand: 'Chromium', version: '145' },
  ],
  fullVersionList: [
    { brand: 'Not:A-Brand', version: '99.0.0.0' },
    { brand, version: '145.0.7632.6' },
    { brand: 'Chromium', version: '145.0.7632.6' },
  ],
});

describe('plainUserAgent', () => {
  it('names Chrome with the reduced version a windowed Chrome sends', () => {
    expect(
      plainUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/145.0.7632.6 Safari/537.36',
      ),
    ).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
    );
    expect(
      plainUserAgent(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/157.0.0.0 Safari/537.36',
      ),
    ).toBe(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36',
    );
  });

  it('leaves a user agent that is not headless as it is', () => {
    const windowed =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36';
    expect(plainUserAgent(windowed)).toBe(windowed);
  });
});

describe('plainHints', () => {
  it('names Google Chrome where the headless shell names HeadlessChrome', () => {
    const plain = plainHints(hints('HeadlessChrome'));
    expect(plain.brands.map((entry) => entry.brand)).toEqual([
      'Not:A-Brand',
      'Google Chrome',
      'Chromium',
    ]);
    expect(plain.fullVersionList[1]).toEqual({ brand: 'Google Chrome', version: '145.0.7632.6' });
  });

  it("keeps the browser's own architecture, platform version, and brands", () => {
    expect(plainHints(hints('Google Chrome'))).toEqual(hints('Google Chrome'));
  });
});

describe('pickBrowser', () => {
  const headless = (major: number): string =>
    `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${major}.0.0.0 Safari/537.36`;

  it('takes the first browser that starts, with its user agent made plain', async () => {
    const asked: string[] = [];
    const picked = await pickBrowser(browserChannels, async (channel) => {
      asked.push(channel);
      if (channel === 'chrome') {
        throw new Error("Chromium distribution 'chrome' is not found");
      }
      return { userAgent: headless(145), hints: hints('HeadlessChrome') };
    });
    expect(asked).toEqual(['chrome', 'chromium']);
    expect(picked.channel).toBe('chromium');
    expect(picked.userAgent).toContain(' Chrome/145.0.0.0 ');
    expect(picked.userAgent).not.toContain('Headless');
    expect(JSON.stringify(picked.hints)).not.toContain('Headless');
    expect(picked.hints.architecture).toBe('arm');
    expect(picked.hints.platformVersion).toBe('27.2.1');
  });

  it('fails with the last reason when no browser starts', async () => {
    await expect(
      pickBrowser(browserChannels, async (channel) => {
        throw new Error(`no ${channel}`);
      }),
    ).rejects.toThrow('no chromium-headless-shell');
  });
});
