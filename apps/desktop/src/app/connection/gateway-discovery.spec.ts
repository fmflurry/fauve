import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GatewayDiscovery } from './gateway-discovery';
import { pairingLink } from './pairing-address';

const invoke = vi.fn<(command: string) => Promise<string[] | null>>();
beforeEach(() => {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  invoke.mockReset();
});

it('checks only distinct HTTPS origins without a bearer, credentials or redirects', async () => {
  invoke.mockResolvedValue([
    'https://mini.test/',
    'https://unrelated.test',
    'https://offline.test',
  ]);
  const check = vi.fn(async (url: string) => {
    if (url.includes('offline')) throw Error();
    return Response.json(
      url.includes('mini.test') ? { service: 'fauve', pairing: 1 } : { ok: true },
    );
  });
  vi.stubGlobal('fetch', check);
  const result = await new GatewayDiscovery().search(
    [
      'http://127.0.0.1:4937',
      'https://mini.test',
      'https://user:pass@private.test',
      'https://localhost',
      'https://example.test/pair#ABCD2345',
    ],
    new AbortController().signal,
  );
  expect(result).toEqual({ gateways: ['https://mini.test'], tailscale: true });
  expect(invoke).toHaveBeenCalledWith('gateway_candidates', {}, undefined);
  expect(check).toHaveBeenCalledTimes(3);
  expect(check).toHaveBeenCalledWith('https://mini.test/v1/pairing/discovery', {
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: expect.any(AbortSignal),
  });
});

it('returns known results at the deadline even if Tailscale hangs', async () => {
  vi.useFakeTimers();
  invoke.mockReturnValue(new Promise(() => {}));
  vi.stubGlobal('fetch', async () => Response.json({ service: 'fauve', pairing: 1 }));
  const pending = new GatewayDiscovery().search(
    ['https://gateway.test:4938'],
    new AbortController().signal,
  );
  await vi.advanceTimersByTimeAsync(3500);
  expect(await pending).toEqual({ gateways: ['https://gateway.test:4938'], tailscale: false });
});

it('cancels the outstanding requests and ignores the directory after leaving', async () => {
  let resolve!: (value: string[]) => void;
  const shell = new Promise<string[]>((done) => {
    resolve = done;
  });
  invoke.mockReturnValue(shell);
  const fetcher = vi.fn(() => new Promise(() => {}));
  vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController();
  const result = new GatewayDiscovery().search(['https://gateway.test'], controller.signal);
  controller.abort();
  resolve(['https://other.test']);
  expect((await result).gateways).toEqual([]);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ signal: expect.objectContaining({ aborted: true }) }),
  );
});

it('accepts a complete pairing link only, without credentials or a query', () => {
  expect(pairingLink('https://mini.test:4938/pair#abcd2345')).toEqual({
    origin: 'https://mini.test:4938',
    code: 'ABCD2345',
  });
  for (const raw of [
    'http://mini.test',
    'https://u@mini.test',
    'https://mini.test/path',
    'https://127.0.0.1',
    'https://mini.test?notice=1',
    'https://mini.test#fragment',
  ])
    expect(pairingLink(raw + '/pair#ABCD2345')).toBeNull();
  expect(pairingLink('https://mini.test/pair#ABCD0123')).toBeNull();
});
