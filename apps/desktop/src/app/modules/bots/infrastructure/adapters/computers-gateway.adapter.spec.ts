import { TestBed } from '@angular/core/testing';
import type { ComputerRegistration } from '@fauve/shared';
import { firstValueFrom } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { ComputersGatewayAdapter } from '@/modules/bots/infrastructure/adapters/computers-gateway.adapter';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

const id = '11111111-1111-4111-8111-111111111111';
const registration: ComputerRegistration = {
  name: 'MacBook',
  platform: 'darwin',
  supported: true,
  enabled: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: null,
};

class FakeEndpoint {
  readonly calls: { method: string; path: string; body?: unknown }[] = [];
  answer: unknown = null;
  stream: Response = new Response(JSON.stringify({ commands: [] }), { status: 200 });

  get(path: string) {
    this.calls.push({ method: 'GET', path });
    return Promise.resolve(this.answer);
  }

  post(path: string, body: unknown) {
    this.calls.push({ method: 'POST', path, body });
    return Promise.resolve(this.answer);
  }

  delete(path: string) {
    this.calls.push({ method: 'DELETE', path });
    return Promise.resolve(null);
  }

  postStream(path: string, body: unknown) {
    this.calls.push({ method: 'POST', path, body });
    return Promise.resolve(this.stream);
  }
}

function setup() {
  const endpoint = new FakeEndpoint();
  TestBed.configureTestingModule({
    providers: [ComputersGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
  });
  return { adapter: TestBed.inject(ComputersGatewayAdapter), endpoint };
}

describe('ComputersGatewayAdapter', () => {
  it('reads the computer list and refuses a malformed one', async () => {
    const { adapter, endpoint } = setup();
    endpoint.answer = { computers: [] };
    await expect(firstValueFrom(adapter.list())).resolves.toEqual([]);
    endpoint.answer = { computers: [{ id: 'nope' }] };
    await expect(firstValueFrom(adapter.list())).rejects.toThrow('The computer list is invalid');
  });

  it('posts an action and reads the answer', async () => {
    const { adapter, endpoint } = setup();
    endpoint.answer = {
      ok: true,
      message: 'Done.',
      screenshotPng: null,
      width: null,
      height: null,
    };
    await expect(firstValueFrom(adapter.act(id, { kind: 'screenshot' }))).resolves.toEqual(
      endpoint.answer,
    );
    expect(endpoint.calls[0]).toEqual({
      method: 'POST',
      path: `/v1/computers/${id}/actions`,
      body: { action: { kind: 'screenshot' } },
    });
  });

  it('polls with the registration and reads the commands', async () => {
    const { adapter, endpoint } = setup();
    endpoint.stream = new Response(
      JSON.stringify({ commands: [{ id, action: { kind: 'screenshot' } }] }),
      { status: 200 },
    );
    await expect(adapter.poll(id, registration, new AbortController().signal)).resolves.toEqual([
      { id, action: { kind: 'screenshot' } },
    ]);
    expect(endpoint.calls[0]).toEqual({
      method: 'POST',
      path: `/v1/computers/${id}/poll?capture=1&focus=1`,
      body: registration,
    });
  });

  it('refuses a poll the gateway turned down or an action it cannot read', async () => {
    const { adapter, endpoint } = setup();
    endpoint.stream = new Response('{}', { status: 403 });
    await expect(adapter.poll(id, registration, new AbortController().signal)).rejects.toThrow(
      'The gateway refused this computer',
    );
    endpoint.stream = new Response(
      JSON.stringify({ commands: [{ id, action: { kind: 'shell' } }] }),
      {
        status: 200,
      },
    );
    await expect(adapter.poll(id, registration, new AbortController().signal)).rejects.toThrow(
      'The gateway sent an invalid action',
    );
  });

  it('answers a command and unregisters', async () => {
    const { adapter, endpoint } = setup();
    await adapter.answer(id, 'c1', { ok: true, message: 'Done.' });
    await adapter.unregister(id);
    expect(endpoint.calls).toEqual([
      {
        method: 'POST',
        path: `/v1/computers/${id}/commands/c1`,
        body: { ok: true, message: 'Done.' },
      },
      { method: 'DELETE', path: `/v1/computers/${id}` },
    ]);
  });
});
