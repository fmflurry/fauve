import {
  deviceIdKey,
  deviceIdentity,
  deviceNameOf,
  devicePlatformOf,
  newDeviceId,
} from './device-identity';

const macSafari =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const macChrome =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const ipadSafari =
  'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const linuxFirefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';

const firstId = '11111111-2222-4333-8444-555555555555';
const secondId = '22222222-3333-4444-8555-666666666666';

describe('device identity', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('names the app and the machine its golem reads', () => {
    expect(deviceNameOf(macSafari, false)).toBe('Safari on macOS');
    expect(deviceNameOf(macChrome, false)).toBe('Chrome on macOS');
    expect(deviceNameOf(ipadSafari, false)).toBe('Safari on iPad');
    expect(deviceNameOf(linuxFirefox, false)).toBe('Firefox on Linux');
    expect(deviceNameOf(macSafari, true)).toBe('Fauve app on macOS');
  });

  it('maps the user agent to the platform the gateway stores', () => {
    expect(devicePlatformOf(macSafari)).toBe('darwin');
    expect(devicePlatformOf(ipadSafari)).toBe('ios');
    expect(devicePlatformOf(linuxFirefox)).toBe('linux');
  });

  it('reads an iPad that calls itself a Mac as an iPad', () => {
    expect(devicePlatformOf(macSafari, 5)).toBe('ios');
    expect(deviceNameOf(macSafari, false, 5)).toBe('Safari on iPad');
    expect(devicePlatformOf(macSafari, 0)).toBe('darwin');
  });

  it('mints an id the gateway accepts', () => {
    expect(newDeviceId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('mints an id once and keeps it for the next request', () => {
    const minted: string[] = [];
    const mint = (): string => {
      const id = minted.length === 0 ? firstId : secondId;
      minted.push(id);
      return id;
    };
    const first = deviceIdentity(macSafari, false, localStorage, mint);
    const second = deviceIdentity(macSafari, false, localStorage, mint);
    expect(first.id).toBe(firstId);
    expect(second.id).toBe(firstId);
    expect(second.name).toBe('Safari on macOS');
    expect(second.platform).toBe('darwin');
    expect(minted).toEqual([firstId]);
    expect(localStorage.getItem(deviceIdKey)).toBe(firstId);
  });

  it('replaces an id that is not a uuid, so the gateway never refuses it', () => {
    localStorage.setItem(deviceIdKey, 'taken-from-another-app');
    expect(deviceIdentity(macSafari, false, localStorage, () => secondId).id).toBe(secondId);
  });

  it('keeps the session working when storage is blocked', () => {
    const blocked = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: (): void => {
        throw new Error('blocked');
      },
    };
    expect(deviceIdentity(macSafari, false, blocked, () => firstId).id).toBe(firstId);
    expect(deviceIdentity(macSafari, false, null, () => secondId).id).toBe(secondId);
  });
});
