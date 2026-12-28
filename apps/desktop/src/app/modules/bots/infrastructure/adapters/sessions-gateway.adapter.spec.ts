import { TestBed } from '@angular/core/testing';
import type { GolemSession } from '@fauve/shared';
import { firstValueFrom } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { SessionsGatewayAdapter } from '@/modules/bots/infrastructure/adapters/sessions-gateway.adapter';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const sessionId = '11111111-2222-4333-8444-555555555555';
const messageId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const session: GolemSession = {
  id: sessionId,
  botId,
  title: 'Fix CI on #229',
  intent: 'make CI green',
  progress: '',
  entities: [],
  openQuestion: null,
  state: 'idle',
  done: false,
  createdAt: '2026-11-25T10:00:00.000Z',
  lastActivityAt: '2026-11-25T10:00:00.000Z',
  closedAt: null,
  digest: null,
  notes: 0,
};

class FakeEndpoint {
  calls: unknown[][] = [];
  answer: unknown = { sessions: [session], choices: [] };

  get(path: string): Promise<unknown> {
    this.calls.push(['GET', path]);
    return Promise.resolve(this.answer);
  }

  post(path: string, body: unknown): Promise<unknown> {
    this.calls.push(['POST', path, body]);
    return Promise.resolve(this.answer);
  }

  patch(path: string, body: unknown): Promise<unknown> {
    this.calls.push(['PATCH', path, body]);
    return Promise.resolve(this.answer);
  }

  delete(path: string): Promise<unknown> {
    this.calls.push(['DELETE', path]);
    return Promise.resolve(null);
  }
}

describe('SessionsGatewayAdapter', () => {
  let endpoint: FakeEndpoint;
  let adapter: SessionsGatewayAdapter;

  beforeEach(() => {
    endpoint = new FakeEndpoint();
    TestBed.configureTestingModule({
      providers: [SessionsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    adapter = TestBed.inject(SessionsGatewayAdapter);
  });

  it('reads the sessions with the picks that wait, and searches the closed ones', async () => {
    expect(await firstValueFrom(adapter.list(botId))).toEqual({ sessions: [session], choices: [] });
    expect(await firstValueFrom(adapter.list(botId, true))).toEqual({
      sessions: [session],
      choices: [],
    });
    expect(await firstValueFrom(adapter.search(botId, 'the lock file'))).toEqual([session]);
    expect(endpoint.calls).toEqual([
      ['GET', `/v1/bots/${botId}/sessions`],
      ['GET', `/v1/bots/${botId}/sessions?prepare=1`],
      ['GET', `/v1/bots/${botId}/sessions?q=the%20lock%20file`],
    ]);
  });

  it('sends a pick, a rename, a close, and the deletion of a record', async () => {
    expect((await firstValueFrom(adapter.route(botId, messageId, 'new'))).sessions).toHaveLength(1);
    endpoint.answer = { ...session, title: 'Fix the lockfile' };
    expect(
      (await firstValueFrom(adapter.update(botId, sessionId, { title: 'Fix the lockfile' }))).title,
    ).toBe('Fix the lockfile');
    await firstValueFrom(adapter.update(botId, sessionId, { state: 'closed' }));
    expect(await firstValueFrom(adapter.forget(botId, sessionId))).toBeUndefined();
    expect(endpoint.calls).toEqual([
      ['POST', `/v1/bots/${botId}/messages/${messageId}/route`, { to: 'new' }],
      ['PATCH', `/v1/bots/${botId}/sessions/${sessionId}`, { title: 'Fix the lockfile' }],
      ['PATCH', `/v1/bots/${botId}/sessions/${sessionId}`, { state: 'closed' }],
      ['DELETE', `/v1/bots/${botId}/sessions/${sessionId}/archive`],
    ]);
  });

  it('refuses an answer that is not a session list or a session', async () => {
    endpoint.answer = { sessions: 'none' };
    await expect(firstValueFrom(adapter.list(botId))).rejects.toBeInstanceOf(GatewayRequestError);
    await expect(firstValueFrom(adapter.route(botId, messageId, sessionId))).rejects.toThrow(
      'The session list is invalid',
    );
    await expect(
      firstValueFrom(adapter.update(botId, sessionId, { state: 'open' })),
    ).rejects.toThrow('The session is invalid');
  });
});
