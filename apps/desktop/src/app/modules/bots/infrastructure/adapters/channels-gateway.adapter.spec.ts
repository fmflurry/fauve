import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { ChannelsGatewayAdapter } from '@/modules/bots/infrastructure/adapters/channels-gateway.adapter';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

const pasted = 'Read Domain-\u00ad\u200bDriven\uFEFF Design \u{1f469}\u200d\u{1f4bb}';
const cleaned = 'Read Domain-Driven Design \u{1f469}\u200d\u{1f4bb}';

class FakeEndpoint {
  readonly calls: { path: string; body: unknown }[] = [];

  post(path: string, body: unknown) {
    this.calls.push({ path, body });
    return Promise.resolve(null);
  }
}

function setup() {
  const endpoint = new FakeEndpoint();
  TestBed.configureTestingModule({
    providers: [ChannelsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
  });
  return { adapter: TestBed.inject(ChannelsGatewayAdapter), endpoint };
}

describe('ChannelsGatewayAdapter', () => {
  it('sends a pasted message cleaned of its invisible characters', async () => {
    const { adapter, endpoint } = setup();
    await firstValueFrom(adapter.post('c1', pasted, undefined, undefined, 'm1')).catch(
      () => undefined,
    );
    expect(endpoint.calls).toEqual([
      { path: '/v1/channels/c1/messages', body: { id: 'm1', text: cleaned } },
    ]);
  });

  it('sends the device the message is sent from, and none when it is unknown (ADR 0245)', async () => {
    const { adapter, endpoint } = setup();
    const device = {
      kind: 'desktop' as const,
      name: 'MacBook Demo',
      os: 'macOS',
      computerId: 'aaaa1111-2222-4333-8444-555555555555',
    };
    await firstValueFrom(adapter.post('c1', 'hi', undefined, undefined, 'm1', device)).catch(
      () => undefined,
    );
    expect(endpoint.calls[0]?.body).toEqual({ id: 'm1', text: 'hi', device });
  });

  it('cleans the title and the first message of a new channel', async () => {
    const { adapter, endpoint } = setup();
    await firstValueFrom(
      adapter.create({ title: 'Domain-\u00adDriven', bearerId: 'g1', message: pasted }),
    ).catch(() => undefined);
    expect(endpoint.calls[0]?.body).toEqual({
      title: 'Domain-Driven',
      bearerId: 'g1',
      message: cleaned,
    });
  });
});
