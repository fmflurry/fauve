import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { VoiceGatewayAdapter } from '@/modules/bots/infrastructure/adapters/voice-gateway.adapter';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

const ready = { state: 'ready', progress: null, message: null };

function setup(answer: unknown, status = 200) {
  const fetched = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    Response.json(answer, { status }),
  );
  vi.stubGlobal('fetch', fetched);
  TestBed.configureTestingModule({
    providers: [
      VoiceGatewayAdapter,
      GatewayEndpoint,
      {
        provide: GatewayUrlPort,
        useValue: { current: () => 'http://host:8787/', token: () => 'device-token' },
      },
    ],
  });
  return { adapter: TestBed.inject(VoiceGatewayAdapter), fetched };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('VoiceGatewayAdapter', () => {
  it('reads the status of the speech model', async () => {
    const { adapter, fetched } = setup(ready);
    await expect(adapter.status()).resolves.toEqual(ready);
    expect(fetched.mock.calls[0]?.[0]).toBe('http://host:8787/v1/voice');
  });

  it('does not send credentials to an insecure remote gateway', async () => {
    const { adapter, fetched } = setup({});
    await expect(
      adapter.stt({ provider: 'voxtral', apiKey: 'example', limitCents: 500, vocabulary: [] }),
    ).rejects.toMatchObject({ code: 'insecure' });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('refuses a malformed status', async () => {
    const { adapter } = setup({ state: 'nope' });
    await expect(adapter.status()).rejects.toThrow('The server answer is invalid');
  });

  it('asks the server to install the model', async () => {
    const { adapter, fetched } = setup({ state: 'installing', progress: 0, message: null }, 202);
    await expect(adapter.install()).resolves.toMatchObject({ state: 'installing' });
    expect(fetched.mock.calls[0]?.[0]).toBe('http://host:8787/v1/voice/install');
    expect(fetched.mock.calls[0]?.[1]?.method).toBe('POST');
  });

  it('sends the recording as bytes, with the device token', async () => {
    const { adapter, fetched } = setup({ text: 'Hello there.' });
    const pcm = new Uint8Array([1, 0, 2, 0]);
    await expect(adapter.transcribe(pcm)).resolves.toBe('Hello there.');
    const init = fetched.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(fetched.mock.calls[0]?.[0]).toBe('http://host:8787/v1/voice/transcribe');
    expect(init?.body).toBe(pcm);
    expect(headers.get('content-type')).toBe('application/octet-stream');
    expect(headers.get('authorization')).toBe('Bearer device-token');
  });

  it('gives the reason the server refused a recording', async () => {
    const { adapter } = setup(
      {
        error: {
          code: 'voice_not_ready',
          message: 'The speech model is not installed on this server',
        },
      },
      409,
    );
    await expect(adapter.transcribe(new Uint8Array(2))).rejects.toMatchObject({
      code: 'voice_not_ready',
      message: 'The speech model is not installed on this server',
    });
  });

  it('refuses a malformed transcript', async () => {
    const { adapter } = setup({ words: 'x' });
    await expect(adapter.transcribe(new Uint8Array(2))).rejects.toThrow(
      'The server answer is invalid',
    );
  });
});
