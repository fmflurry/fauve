import { GatewayConnection } from '@/connection/gateway-connection';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import {
  encodeServerEvent,
  type ChatMessage,
  type DeviceDescriptor,
  type Place,
  type ServerEvent,
} from '@fauve/shared';
import type { ChatTurnSnapshot } from '@/modules/bots/core/ports/send-message.port';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import {
  BotsGatewayAdapter,
  STREAM_IDLE_MS,
} from '@/modules/bots/infrastructure/adapters/bots-gateway.adapter';
import { OAuthLoopback } from '@/modules/bots/infrastructure/adapters/oauth-loopback';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const hello: ChatMessage = {
  id: '11111111-2222-4333-8444-555555555555',
  botId,
  role: 'user',
  content: 'hello',
  createdAt: '2026-11-07T10:00:00.000Z',
  sourceDeviceId: null,
  screenshotId: null,
};
const reply: ChatMessage = {
  ...hello,
  id: '22222222-3333-4444-8555-666666666666',
  role: 'assistant',
  content: 'Echo',
  createdAt: '2026-11-07T10:00:02.000Z',
};

class StreamingEndpoint {
  events: ServerEvent[] = [];
  stored: ChatMessage[] = [];
  bodies: unknown[] = [];
  hang = false;

  get(): Promise<unknown> {
    return Promise.resolve({ messages: this.stored });
  }

  oneChunk = false;

  postStream(_path: string, sent: unknown): Promise<Response> {
    this.bodies.push(sent);
    const frames = this.events.map(encodeServerEvent);
    const chunks = this.oneChunk ? [frames.join('')] : frames;
    const hang = this.hang;
    return Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of chunks) {
              controller.enqueue(new TextEncoder().encode(chunk));
            }
            if (!hang) {
              controller.close();
            }
          },
        }),
        { status: 200 },
      ),
    );
  }
}

function run(
  events: ServerEvent[],
  oneChunk = false,
): Promise<{ snapshots: ChatTurnSnapshot[]; failed: boolean }> {
  const endpoint = new StreamingEndpoint();
  endpoint.events = events;
  endpoint.oneChunk = oneChunk;
  TestBed.configureTestingModule({
    providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
  });
  const snapshots: ChatTurnSnapshot[] = [];
  return new Promise((resolve) => {
    TestBed.inject(BotsGatewayAdapter)
      .send(botId, 'hello')
      .subscribe({
        next: (snapshot) => snapshots.push(snapshot),
        error: () => resolve({ snapshots, failed: true }),
        complete: () => resolve({ snapshots, failed: false }),
      });
  });
}

describe('Mistral sign-in', () => {
  it('requests a device code for a remote web client and preserves local and native sign-in', async () => {
    let url = 'https://mini.example.com';
    let native = false;
    const calls: string[] = [];
    const login = {
      url: 'https://auth.mistral.ai/device',
      userCode: 'ABCD-EFGH',
      needsCode: false,
    };
    const endpoint = {
      baseUrl: () => url,
      post: (path: string) => {
        calls.push(path);
        return Promise.resolve(login);
      },
    };
    TestBed.configureTestingModule({
      providers: [
        BotsGatewayAdapter,
        { provide: GatewayEndpoint, useValue: endpoint },
        { provide: OAuthLoopback, useValue: { available: () => native } },
      ],
    });
    const adapter = TestBed.inject(BotsGatewayAdapter);
    expect(await firstValueFrom(adapter.startProviderSignIn('vibe'))).toEqual(login);
    native = true;
    await firstValueFrom(adapter.startProviderSignIn('vibe'));
    native = false;
    url = 'http://127.0.0.1:4937';
    await firstValueFrom(adapter.startProviderSignIn('vibe'));
    expect(calls).toEqual([
      '/v1/agents/vibe/login?flow=device',
      '/v1/agents/vibe/login',
      '/v1/agents/vibe/login',
    ]);
  });
});

describe('BotsGatewayAdapter retry', () => {
  it('sends the request id and shows a stored message and reply once', async () => {
    const endpoint = new StreamingEndpoint();
    endpoint.stored = [hello, reply];
    endpoint.events = [ack, { type: 'chat.done', requestId: 'req-1', assistantMessage: reply }];
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const snapshots: ChatTurnSnapshot[] = [];
    await new Promise<void>((resolve, reject) => {
      TestBed.inject(BotsGatewayAdapter)
        .send(botId, 'hello', undefined, 'req-1')
        .subscribe({
          next: (snapshot) => snapshots.push(snapshot),
          error: reject,
          complete: resolve,
        });
    });
    expect(endpoint.bodies).toEqual([{ content: 'hello', requestId: 'req-1' }]);
    expect(snapshots.map((snapshot) => snapshot.messages)).toEqual([
      [hello, reply],
      [hello, reply],
    ]);
  });
});

describe('BotsGatewayAdapter on a golem that routes', () => {
  it('sends the picked session, and ends on where the message went with no reply of its own', async () => {
    const endpoint = new StreamingEndpoint();
    endpoint.stored = [hello];
    endpoint.events = [
      ack,
      {
        type: 'chat.routed',
        requestId: 'req-1',
        sessionId: '11111111-2222-4333-8444-555555555555',
        title: 'Fix CI',
        mode: 'new',
        by: 'rule',
      },
    ];
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const snapshots: ChatTurnSnapshot[] = [];
    await new Promise<void>((resolve, reject) => {
      TestBed.inject(BotsGatewayAdapter)
        .send(botId, 'hello', undefined, 'req-1', undefined, 'new')
        .subscribe({
          next: (snapshot) => snapshots.push(snapshot),
          error: reject,
          complete: resolve,
        });
    });
    expect(endpoint.bodies).toEqual([{ content: 'hello', requestId: 'req-1', sessionId: 'new' }]);
    expect(snapshots.map((snapshot) => snapshot.messages)).toEqual([[hello]]);
  });

  it('keeps the session a stored row belongs to, and drops one that is not a string', async () => {
    const sessionId = '11111111-2222-4333-8444-555555555555';
    const endpoint = new StreamingEndpoint();
    endpoint.stored = [
      { ...hello, sessionId, boardId: 'regatta' },
      { ...reply, sessionId: 7, boardId: 9 } as unknown as ChatMessage,
    ];
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const loaded = await firstValueFrom(TestBed.inject(BotsGatewayAdapter).load(botId));
    expect(loaded).toEqual([{ ...hello, sessionId, boardId: 'regatta' }, reply]);
  });

  it("hides the trailing CARD WAITING line of a golem's stored row, never the owner's (ADR 0254)", async () => {
    const endpoint = new StreamingEndpoint();
    endpoint.stored = [
      { ...hello, content: 'Note it.\nCARD WAITING: mine' },
      { ...reply, content: 'PR #364 est ouverte.\nCARD WAITING: #364 attend le merge de Shipper' },
    ];
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const loaded = await firstValueFrom(TestBed.inject(BotsGatewayAdapter).load(botId));
    expect(loaded.map((message) => message.content)).toEqual([
      'Note it.\nCARD WAITING: mine',
      'PR #364 est ouverte.',
    ]);
  });
});

describe('BotsGatewayAdapter notify verdict', () => {
  it("carries the gateway's notify verdict on the last snapshot only when it sent one", async () => {
    const run = async (done: Record<string, unknown>): Promise<ChatTurnSnapshot | undefined> => {
      TestBed.resetTestingModule();
      const endpoint = new StreamingEndpoint();
      endpoint.stored = [hello, reply];
      endpoint.events = [
        ack,
        { type: 'chat.done', requestId: 'req-1', assistantMessage: reply, ...done },
      ];
      TestBed.configureTestingModule({
        providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
      });
      const snapshots: ChatTurnSnapshot[] = [];
      await new Promise<void>((resolve, reject) => {
        TestBed.inject(BotsGatewayAdapter)
          .send(botId, 'hello', undefined, 'req-1')
          .subscribe({
            next: (snapshot) => snapshots.push(snapshot),
            error: reject,
            complete: resolve,
          });
      });
      return snapshots.at(-1);
    };
    expect((await run({ notify: false }))?.notify).toBe(false);
    expect((await run({ notify: true }))?.notify).toBe(true);
    expect(await run({})).not.toHaveProperty('notify');
  });
});

describe('BotsGatewayAdapter steer', () => {
  const steer = (
    post: (path: string, body: unknown) => Promise<unknown>,
    content = 'hello',
    device?: DeviceDescriptor,
    voiceCallId?: string,
    viewing?: Place,
  ): Promise<ChatMessage | null> => {
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: { post } }],
    });
    return new Promise((resolve, reject) => {
      TestBed.inject(BotsGatewayAdapter)
        .steer(botId, content, undefined, 'req-1', device, voiceCallId, viewing)
        .subscribe({ next: resolve, error: reject });
    });
  };

  it('sends the same call key to steer and reads the spoken marker', async () => {
    const voiceCallId = crypto.randomUUID();
    const message = await steer(
      (_path, body) => {
        expect(body).toMatchObject({ voiceCall: true, voiceCallId });
        return Promise.resolve({ message: { ...hello, spoken: true } });
      },
      'Donc…',
      undefined,
      voiceCallId,
    );
    expect(message?.spoken).toBe(true);
  });

  it('posts the message to the running turn and returns the stored row', async () => {
    const calls: unknown[] = [];
    const message = await steer((path, body) => {
      calls.push([path, body]);
      return Promise.resolve({ message: hello });
    });
    expect(calls).toEqual([
      [`/v1/bots/${botId}/steer`, { content: 'hello', replyToId: undefined, requestId: 'req-1' }],
    ]);
    expect(message).toEqual(hello);
  });

  it('says what was open beside the companion', async () => {
    const viewing = { kind: 'boards', id: 'web' } as const;
    const bodies: unknown[] = [];
    await steer(
      (_path, body) => {
        bodies.push(body);
        return Promise.resolve({ message: hello });
      },
      'hello',
      undefined,
      undefined,
      viewing,
    );
    expect(bodies).toEqual([expect.objectContaining({ viewing })]);
  });

  it('sends the device the message is sent from (ADR 0245)', async () => {
    const calls: unknown[] = [];
    const device: DeviceDescriptor = {
      kind: 'web',
      name: 'Chrome on Linux',
      os: 'Linux',
      computerId: null,
    };
    await steer(
      (_path, body) => {
        calls.push(body);
        return Promise.resolve({ message: hello });
      },
      'hello',
      device,
    );
    expect(calls).toEqual([{ content: 'hello', replyToId: undefined, requestId: 'req-1', device }]);
  });

  it('sends a pasted message cleaned of its invisible characters (ADR 0228)', async () => {
    const calls: unknown[] = [];
    await steer((path, body) => {
      calls.push(body);
      return Promise.resolve({ message: hello });
    }, 'Domain-\u00ad\u200bDriven\uFEFF \u{1f469}\u200d\u{1f4bb}');
    expect(calls).toEqual([
      {
        content: 'Domain-Driven \u{1f469}\u200d\u{1f4bb}',
        replyToId: undefined,
        requestId: 'req-1',
      },
    ]);
  });

  it('answers null when no turn can take it or the gateway has no such route', async () => {
    for (const code of ['not_steerable', 'not_found'] as const) {
      TestBed.resetTestingModule();
      expect(
        await steer(() => Promise.reject(new GatewayRequestError(code, 'refused'))),
      ).toBeNull();
    }
  });

  it('fails when the gateway cannot be reached', async () => {
    await expect(
      steer(() => Promise.reject(new GatewayRequestError('unavailable', 'Gateway unavailable'))),
    ).rejects.toBeInstanceOf(GatewayRequestError);
  });
});

describe('chat history over HTTP', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        BotsGatewayAdapter,
        GatewayEndpoint,
        { provide: GatewayUrlPort, useValue: { current: () => 'https://mini', token: () => '' } },
      ],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('treats a failed body download after the headers as a connection failure', async () => {
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('Connection lost'));
        },
      }),
    );
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    await expect(
      firstValueFrom(TestBed.inject(BotsGatewayAdapter).load(botId)),
    ).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it('aborts a stalled history request and treats proxy timeouts the same way', async () => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      )
      .mockResolvedValueOnce(
        Response.json({ error: { code: 'timeout', message: 'Too slow' } }, { status: 504 }),
      );
    const adapter = TestBed.inject(BotsGatewayAdapter);
    const pending = firstValueFrom(adapter.load(botId));
    controller.abort(new DOMException('Timed out', 'TimeoutError'));
    await expect(pending).rejects.toMatchObject({ code: 'unavailable' });
    await expect(firstValueFrom(adapter.load(botId))).rejects.toMatchObject({
      code: 'unavailable',
    });
  });
});

describe('BotsGatewayAdapter messages', () => {
  function history(payload: unknown): BotsGatewayAdapter {
    const endpoint = new StreamingEndpoint();
    endpoint.get = () => Promise.resolve(payload);
    endpoint.events = [ack, { type: 'chat.done', requestId: 'req-1', assistantMessage: reply }];
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    return TestBed.inject(BotsGatewayAdapter);
  }

  it('loads the latest reply past empty and malformed history rows in order', async () => {
    const port = history({
      messages: [hello, { ...reply, content: '' }, null, { ...hello, role: 'unknown' }, reply],
    });
    expect(await firstValueFrom(port.load(botId))).toEqual([hello, reply]);
  });

  it('can send again even if the only prior reply was empty', async () => {
    const port = history({ messages: [{ ...reply, content: '' }] });
    const turn = await firstValueFrom(port.send(botId, 'hello'));
    expect(turn.messages).toContainEqual(hello);
  });

  it.each([{ messages: 'bad' }, { messages: [null, { role: 'unknown' }] }])(
    'rejects unusable history %j',
    async (payload) => {
      await expect(firstValueFrom(history(payload).load(botId))).rejects.toThrow(
        'Message list is invalid',
      );
    },
  );

  it('keeps the reply target and the known reactions of a message', async () => {
    const endpoint = new StreamingEndpoint();
    endpoint.get = () =>
      Promise.resolve({
        messages: [{ ...reply, replyToId: hello.id, reactions: ['❤️', '🤖'] }],
      });
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const messages = await new Promise<ChatMessage[]>((resolve, reject) => {
      TestBed.inject(BotsGatewayAdapter).load(botId).subscribe({ next: resolve, error: reject });
    });
    expect(messages).toEqual([{ ...reply, replyToId: hello.id, reactions: ['❤️'] }]);
  });

  it("keeps a routine prompt's origin and drops an unknown one", async () => {
    const endpoint = new StreamingEndpoint();
    endpoint.get = () =>
      Promise.resolve({
        messages: [
          { ...hello, origin: 'routine' },
          { ...reply, origin: 'x' },
        ],
      });
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const messages = await new Promise<ChatMessage[]>((resolve, reject) => {
      TestBed.inject(BotsGatewayAdapter).load(botId).subscribe({ next: resolve, error: reject });
    });
    expect(messages).toEqual([{ ...hello, origin: 'routine' }, reply]);
  });

  it('keeps the files a reply carries, and drops a broken list', async () => {
    const attachment = {
      id: 'cccccccc-dddd-4eee-8fff-000000000000',
      token: '00000000000000000000000000000001',
      name: 'report.html',
      kind: 'html',
      size: 2048,
    };
    const endpoint = new StreamingEndpoint();
    endpoint.get = () =>
      Promise.resolve({
        messages: [
          { ...reply, attachments: [attachment] },
          { ...hello, attachments: [{ ...attachment, kind: 'script' }] },
        ],
      });
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const messages = await new Promise<ChatMessage[]>((resolve, reject) => {
      TestBed.inject(BotsGatewayAdapter).load(botId).subscribe({ next: resolve, error: reject });
    });
    expect(messages).toEqual([{ ...reply, attachments: [attachment] }, hello]);
  });
});

describe('BotsGatewayAdapter server settings', () => {
  const settings = {
    name: 'Mac mini',
    defaultModel: null,
    defaultEffort: null,
    approvalTimeoutMs: 60_000,
    scheduler: true,
    autonomous: true,
  };

  function adapter(get: (path: string) => unknown, patched: unknown[] = []): BotsGatewayAdapter {
    const endpoint = {
      get: (path: string) => Promise.resolve(get(path)),
      patch: (path: string, body: unknown) => {
        patched.push([path, body]);
        return Promise.resolve({ ...settings, ...(body as object) });
      },
    };
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    return TestBed.inject(BotsGatewayAdapter);
  }

  const first = <T>(source: { subscribe: (o: object) => unknown }): Promise<T> =>
    new Promise((resolve, reject) => source.subscribe({ next: resolve, error: reject }));

  it("patches a routine's edit on that golem's routine path", async () => {
    const patched: unknown[] = [];
    const port = adapter(() => settings, patched);
    await new Promise<void>((resolve, reject) =>
      port
        .updateRoutine('bot 1', 'routine/2', { prompt: 'check the mail' })
        .subscribe({ complete: resolve, error: reject }),
    );
    expect(patched).toEqual([
      ['/v1/bots/bot%201/routines/routine%2F2', { prompt: 'check the mail' }],
    ]);
  });

  it("patches a skill's All golems switch on its library path", async () => {
    const patched: unknown[] = [];
    const port = adapter(() => settings, patched);
    await new Promise<void>((resolve, reject) =>
      port.setSkillGlobal('greet', true).subscribe({ complete: resolve, error: reject }),
    );
    expect(patched).toEqual([['/v1/skills/greet', { global: true }]]);
  });

  it('reads and patches the settings, and reads the library alone with no bot', async () => {
    const paths: string[] = [];
    const patched: unknown[] = [];
    const port = adapter((path) => {
      paths.push(path);
      return path === '/v1/skills' ? { skills: [{ name: 'greet', body: 'Say hello.' }] } : settings;
    }, patched);
    expect(await first(port.settings())).toEqual({
      ...settings,
      defaultAgent: null,
      routineModel: null,
      icon: null,
      providerFallback: false,
      providerFallbacks: null,
      orchestration: false,
      sessionsRunningMax: 3,
      orchestratorModel: null,
      browserBackend: 'playwright',
      usageRetentionDays: 90,
      companionId: null,
      companionManner: null,
    });
    expect(await first(port.updateSettings({ scheduler: false }))).toEqual({
      ...settings,
      scheduler: false,
      defaultAgent: null,
      routineModel: null,
      icon: null,
      providerFallback: false,
      providerFallbacks: null,
      orchestration: false,
      sessionsRunningMax: 3,
      orchestratorModel: null,
      browserBackend: 'playwright',
      usageRetentionDays: 90,
      companionId: null,
      companionManner: null,
    });
    expect(patched).toEqual([['/v1/settings', { scheduler: false }]]);
    expect(await first(port.skills(null))).toEqual({
      enabled: [],
      library: [{ name: 'greet', body: 'Say hello.' }],
    });
    expect(paths).toEqual(['/v1/settings', '/v1/skills']);
  });

  it('keeps the skill list when one row is malformed, and shows an over-long body', async () => {
    const long = { name: 'show_me', body: 'x'.repeat(11386) };
    let payload: unknown = {
      skills: [{ name: 'greet', body: 'Say hello.' }, { name: 'Bad Name', body: 'x' }, long],
    };
    const port = adapter(() => payload);
    expect(await first(port.skills(botId))).toEqual({
      enabled: ['greet', 'show_me'],
      library: [{ name: 'greet', body: 'Say hello.' }, long],
    });
    payload = { skills: 'x' };
    await expect(first(port.skills(null))).rejects.toThrow('Skill list is invalid');
  });

  it('refuses a malformed settings or model payload', async () => {
    const port = adapter((path) => (path === '/v1/models' ? { models: 'x' } : { name: 3 }));
    await expect(first(port.settings())).rejects.toThrow('Server settings payload is invalid');
    await expect(first(port.serverModels())).rejects.toThrow('The model list is invalid');
  });
});

describe('BotsGatewayAdapter provider usage', () => {
  const first = <T>(source: { subscribe: (o: object) => unknown }): Promise<T> =>
    new Promise((resolve, reject) => source.subscribe({ next: resolve, error: reject }));

  function adapter(reply: unknown, paths: string[] = []): BotsGatewayAdapter {
    const endpoint = {
      get: (path: string) => {
        paths.push(path);
        return Promise.resolve(reply);
      },
    };
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    return TestBed.inject(BotsGatewayAdapter);
  }

  it('reads the windows and asks for a fresh read on refresh', async () => {
    const paths: string[] = [];
    const providers = [
      {
        id: 'claude',
        label: 'Claude Code',
        state: 'ok',
        windows: [{ id: '5h', usedPercent: 4, resetsAt: null }],
        message: null,
        canSignIn: false,
      },
    ];
    const port = adapter({ providers }, paths);
    expect(await first(port.usage())).toEqual(providers);
    expect(await first(port.usage(true))).toEqual(providers);
    expect(paths).toEqual(['/v1/providers/usage', '/v1/providers/usage?refresh=1']);
  });

  it('refuses a malformed provider usage payload', async () => {
    const port = adapter({ providers: [{ id: 'claude' }] });
    await expect(first(port.usage())).rejects.toThrow('The provider usage list is invalid');
  });
});

describe('BotsGatewayAdapter agent versions', () => {
  function adapter(reply: () => Promise<unknown>, paths: string[]): BotsGatewayAdapter {
    const endpoint = {
      get: (path: string) => {
        paths.push(path);
        return reply();
      },
    };
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    return TestBed.inject(BotsGatewayAdapter);
  }

  const first = <T>(source: { subscribe: (o: object) => unknown }): Promise<T> =>
    new Promise((resolve, reject) => source.subscribe({ next: resolve, error: reject }));

  it('reads the versions, and reads none from a gateway without them or a malformed reply', async () => {
    const paths: string[] = [];
    const versions = [{ id: 'opencode', version: '2.2.7', latest: '2.3.0' }];
    const port = adapter(() => Promise.resolve({ versions }), paths);
    expect(await first(port.agentVersions())).toEqual(versions);
    expect(paths).toEqual(['/v1/agents/versions']);
    TestBed.resetTestingModule();
    const old = adapter(() => Promise.reject(new Error('Not found')), []);
    expect(await first(old.agentVersions())).toEqual([]);
    TestBed.resetTestingModule();
    const bad = adapter(() => Promise.resolve({ versions: [{ id: 'x', version: 'v' }] }), []);
    expect(await first(bad.agentVersions())).toEqual([]);
  });
});

describe('BotsGatewayAdapter phone pairing', () => {
  function adapter(reply: unknown, posted: unknown[]): BotsGatewayAdapter {
    const endpoint = {
      post: (path: string, body: unknown) => {
        posted.push([path, body]);
        return Promise.resolve(reply);
      },
    };
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    return TestBed.inject(BotsGatewayAdapter);
  }

  const first = <T>(source: { subscribe: (o: object) => unknown }): Promise<T> =>
    new Promise((resolve, reject) => source.subscribe({ next: resolve, error: reject }));

  it('asks for a phone code, so the paired device has the phone role', async () => {
    const posted: unknown[] = [];
    const code = {
      code: 'ABCD2345',
      expiresAt: '2026-11-09T10:10:00.000Z',
      name: 'Phone',
      platform: 'ios',
    };
    expect(await first(adapter(code, posted).pairDevice())).toEqual(code);
    expect(posted).toEqual([['/v1/pairing', { name: 'Phone', platform: 'ios' }]]);
  });

  it('asks for a computer code with the selected platform', async () => {
    const posted: unknown[] = [];
    const code = { code: 'ABCD2345', expiresAt: '2026-11-09T10:10:00.000Z' };
    const mac = { name: 'Mac', platform: 'darwin' } as const;
    await first(adapter({ ...code, ...mac }, posted).pairDevice(mac));
    expect(posted.at(-1)).toEqual(['/v1/pairing', mac]);
  });

  it('installs an agent and returns the list after', async () => {
    const posted: unknown[] = [];
    const agents = [{ id: 'claude', label: 'Claude Code', installed: true, installHint: null }];
    expect(await first(adapter({ agents }, posted).installAgent('claude'))).toEqual(agents);
    expect(posted).toEqual([['/v1/agents/claude/install', {}]]);
  });

  it('refuses a malformed pairing code', async () => {
    await expect(first(adapter({ code: 'nope' }, []).pairDevice())).rejects.toThrow(
      'The pairing code is invalid',
    );
  });
});

const ack: ServerEvent = { type: 'chat.ack', requestId: 'req-1', userMessage: hello };
const thinking: ServerEvent = {
  type: 'chat.status',
  requestId: 'req-1',
  status: 'Working through it',
};
const delta = (text: string): ServerEvent => ({
  type: 'chat.delta',
  requestId: 'req-1',
  delta: text,
});

describe('BotsGatewayAdapter MCP servers', () => {
  const fetchServer = { name: 'fetch-1', command: 'uvx', args: ['mcp-server-fetch'] };

  function adapter(
    routes: Record<string, unknown>,
    calls: unknown[],
    loopback?: Partial<OAuthLoopback>,
  ): BotsGatewayAdapter {
    const endpoint = {
      get: (path: string) => {
        calls.push(['GET', path]);
        return path in routes
          ? Promise.resolve(routes[path])
          : Promise.reject(new Error('Not found'));
      },
      put: (path: string, body: unknown) => {
        calls.push(['PUT', path, body]);
        return Promise.resolve(body);
      },
      delete: (path: string) => {
        calls.push(['DELETE', path]);
        return Promise.resolve(null);
      },
      post: (path: string, body: unknown) => {
        calls.push(['POST', path, body]);
        return path in routes
          ? Promise.resolve(routes[path])
          : Promise.reject(new Error('Not found'));
      },
      baseUrl: () => 'http://127.0.0.1:4937',
    };
    TestBed.configureTestingModule({
      providers: [
        BotsGatewayAdapter,
        { provide: GatewayEndpoint, useValue: endpoint },
        ...(loopback === undefined ? [] : [{ provide: OAuthLoopback, useValue: loopback }]),
      ],
    });
    return TestBed.inject(BotsGatewayAdapter);
  }

  const first = <T>(source: { subscribe: (o: object) => unknown }): Promise<T> =>
    new Promise((resolve, reject) =>
      source.subscribe({ next: resolve, error: reject, complete: () => resolve(undefined as T) }),
    );

  it('lists, saves, and deletes a server under the bot, with the name in the path only', async () => {
    const calls: unknown[] = [];
    const base = `/v1/bots/${botId}/mcp-servers`;
    const port = adapter(
      { [base + '?includeOAuthClient=1&includeEnv=1']: { servers: [fetchServer] } },
      calls,
    );
    expect(await first(port.mcpServers(botId))).toEqual([fetchServer]);
    await first(port.saveMcpServer(botId, fetchServer));
    await first(port.deleteMcpServer(botId, 'fetch-1'));
    await first(port.setMcpAskEachTool(botId, 'fetch-1', true));
    expect(calls).toEqual([
      ['GET', base + '?includeOAuthClient=1&includeEnv=1'],
      ['PUT', `${base}/fetch-1`, { command: 'uvx', args: ['mcp-server-fetch'] }],
      ['DELETE', `${base}/fetch-1`],
      ['PUT', `${base}/fetch-1`, { askEachTool: true }],
    ]);
  });

  it('edits the server-wide servers at /v1/mcp-servers and switches them per bot', async () => {
    const calls: unknown[] = [];
    const access = `/v1/bots/${botId}/shared-mcp-servers`;
    const port = adapter(
      {
        '/v1/mcp-servers?includeOAuthClient=1&includeEnv=1': { servers: [fetchServer] },
        [access]: { servers: [{ name: 'fetch-1', enabled: true }] },
      },
      calls,
    );
    expect(await first(port.mcpServers('shared'))).toEqual([fetchServer]);
    await first(port.saveMcpServer('shared', fetchServer));
    expect(await first(port.sharedMcpAccess(botId))).toEqual([{ name: 'fetch-1', enabled: true }]);
    await first(port.setSharedMcpEnabled(botId, 'fetch-1', false));
    expect(calls).toEqual([
      ['GET', '/v1/mcp-servers?includeOAuthClient=1&includeEnv=1'],
      ['PUT', '/v1/mcp-servers/fetch-1', { command: 'uvx', args: ['mcp-server-fetch'] }],
      ['GET', access],
      ['PUT', `${access}/fetch-1`, { enabled: false }],
    ]);
  });

  it('starts a sign-in with the gateway URL this client uses, and refuses a non-https page', async () => {
    const calls: unknown[] = [];
    const signIn = `/v1/bots/${botId}/mcp-servers/executor/sign-in`;
    const start = { mode: 'browser', authorizationUrl: 'https://signin.example/a' };
    const routes: Record<string, unknown> = { [signIn]: start };
    const port = adapter(routes, calls);
    expect(await first(port.signInMcpServer(botId, 'executor'))).toEqual(start);
    await first(port.signOutMcpServer(botId, 'executor'));
    expect(calls).toEqual([
      ['POST', signIn, { gatewayUrl: 'http://127.0.0.1:4937' }],
      ['DELETE', signIn],
    ]);
    routes[signIn] = { mode: 'browser', authorizationUrl: 'javascript:alert(1)' };
    await expect(first(port.signInMcpServer(botId, 'executor'))).rejects.toThrow(
      'Sign-in reply is invalid',
    );
  });

  it('in the desktop shell, returns a browser sign-in to a loopback listener and hands it on', async () => {
    const calls: unknown[] = [];
    const signIn = `/v1/bots/${botId}/mcp-servers/executor/sign-in`;
    const start = { mode: 'browser', authorizationUrl: 'https://signin.example/a' };
    const port = adapter({ [signIn]: start, [`${signIn}/complete`]: null }, calls, {
      available: () => true,
      start: () => Promise.resolve('http://127.0.0.1:53111/callback'),
      wait: (state: string) => Promise.resolve({ state, code: 'c1', error: null }),
    });
    await first(port.signInMcpServer(botId, 'executor'));
    expect(await first(port.finishMcpSignIn(botId, 'executor', 's1'))).toBe(true);
    expect(calls).toEqual([
      [
        'POST',
        signIn,
        { gatewayUrl: 'http://127.0.0.1:4937', redirectUri: 'http://127.0.0.1:53111/callback' },
      ],
      ['POST', `${signIn}/complete`, { state: 's1', code: 'c1' }],
    ]);
    TestBed.resetTestingModule();
    const plain = adapter({}, [], { available: () => false });
    expect(await first(plain.finishMcpSignIn(botId, 'executor', 's1'))).toBe(false);
  });

  it('still loads the bot context from an older gateway with no MCP route', async () => {
    const bot = `/v1/bots/${botId}`;
    const port = adapter(
      {
        [`${bot}/memory`]: { botId, text: '', updatedAt: null },
        [`${bot}/skills`]: { skills: [] },
        [`${bot}/workspace`]: { files: [] },
        [`${bot}/browser`]: { botId, phase: 'closed', profilePath: 'p', lastUrl: null },
        [`${bot}/routines`]: { routines: [] },
      },
      [],
    );
    const context = await first<{ mcp: string; skills: string }>(port.loadContext(botId));
    expect(context.mcp).toBe('No MCP servers');
    expect(context.skills).toBe('No skills');
  });

  it.each([
    ['', '', true, 'No memory yet'],
    ['', 'Cousin: Leo', true, '1 shared'],
    ['Port 4937', '', true, '1 memory'],
    ['Port 4937\nPort 4938', 'Cousin: Leo\n\nLives in Lyon', true, '2 memories · 2 shared'],
    ['Port 4937', 'Cousin: Leo', false, '1 memory'],
  ])(
    'counts what the agent knows: own %j, shared %j, reads shared %s',
    async (own, shared, readsSharedMemory, summary) => {
      const bot = `/v1/bots/${botId}`;
      const calls: unknown[] = [];
      const port = adapter(
        {
          [`${bot}/memory`]: { botId, text: own, updatedAt: null, readsSharedMemory },
          '/v1/shared/memory': { text: shared, updatedAt: null },
          [`${bot}/skills`]: { skills: [] },
          [`${bot}/workspace`]: { files: [] },
          [`${bot}/browser`]: { botId, phase: 'closed', profilePath: 'p', lastUrl: null },
          [`${bot}/routines`]: { routines: [] },
        },
        calls,
      );
      const context = await first<{ memory: string }>(port.loadContext(botId));
      expect(context.memory).toBe(summary);
      expect(calls.some((call) => String(call).includes('/v1/shared/memory'))).toBe(
        readsSharedMemory,
      );
      expect(await first(port.memory({ kind: 'bot', botId }))).toEqual({
        text: own,
        updatedAt: null,
        readsSharedMemory,
      });
    },
  );
});

describe('BotsGatewayAdapter chat stream', () => {
  const statusOf = (status: string, kind: 'intent' | 'tool' | 'reasoning'): ServerEvent => ({
    type: 'chat.status',
    requestId: 'req-1',
    status,
    kind,
  });
  const shown = async (events: ServerEvent[]): Promise<(string | null | undefined)[]> =>
    (await run([ack, ...events])).snapshots
      .slice(1, 1 + events.length)
      .map((snapshot) => snapshot.status);

  it('identifies only the rows from this place request, including the streaming draft', async () => {
    const endpoint = new StreamingEndpoint();
    endpoint.stored = [{ ...hello, id: 'older' }];
    endpoint.events = [
      ack,
      delta('Hi'),
      { type: 'chat.done', requestId: 'req-1', assistantMessage: reply },
    ];
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const snapshots: ChatTurnSnapshot[] = [];
    await new Promise<void>((resolve, reject) => {
      TestBed.inject(BotsGatewayAdapter)
        .send(
          botId,
          'hello',
          undefined,
          'req-1',
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          { kind: 'plugins', id: 'agenda' },
        )
        .subscribe({
          next: (snapshot) => snapshots.push(snapshot),
          error: reject,
          complete: resolve,
        });
    });
    expect(snapshots[1]?.draftId).toBeTruthy();
    expect(snapshots.map((row) => row.requestMessageIds)).toEqual([
      [hello.id],
      [hello.id, snapshots[1]?.draftId],
      [hello.id, reply.id],
    ]);
  });

  it("keeps the bot's intent shown while its reply text streams, even after a tool title", async () => {
    expect(
      await shown([
        statusOf('Vérification du statut', 'intent'),
        delta('Le'),
        statusOf('Searching the web', 'tool'),
        delta(' statut'),
      ]),
    ).toEqual([
      'Vérification du statut',
      'Vérification du statut',
      'Searching the web',
      'Vérification du statut',
    ]);
  });

  it('says Writing the reply while text streams when the bot gave no intent', async () => {
    expect(await shown([statusOf('Working through it', 'reasoning'), delta('Hi')])).toEqual([
      'Working through it',
      'Writing the reply',
    ]);
  });

  it('shows the status, grows one draft reply, then swaps in the stored reply', async () => {
    const { snapshots, failed } = await run([
      ack,
      thinking,
      delta('E'),
      delta('cho'),
      { type: 'chat.done', requestId: 'req-1', assistantMessage: reply },
    ]);
    expect(failed).toBe(false);
    const [acked, status, first, second, done] = snapshots;
    expect(acked?.messages).toEqual([hello]);
    expect(status).toMatchObject({ messages: [hello], status: 'Working through it' });
    expect(status?.streaming).toBeUndefined();
    expect(first).toMatchObject({ streaming: true, status: 'Writing the reply' });
    expect(first?.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'E', botId });
    expect(second?.messages.at(-1)?.content).toBe('Echo');
    expect(second?.messages.at(-1)?.id).toBe(first?.messages.at(-1)?.id);
    expect(second?.messages.at(-1)?.createdAt).toBe(first?.messages.at(-1)?.createdAt);
    expect(done?.messages).toEqual([hello, reply]);
    expect(first?.source).toBe('delta');
    expect(done?.done).toBe(true);
    expect(done?.streaming).toBeUndefined();
    expect(snapshots).toHaveLength(5);
  });

  it('gives one snapshot for a burst of tokens that arrives in one chunk, so the chat draws once', async () => {
    const words = Array.from({ length: 40 }, (_, index) => `w${index} `);
    const { snapshots, failed } = await run([ack, thinking, ...words.map(delta)], true);
    expect(failed).toBe(false);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]?.messages[0]).toEqual(hello);
    expect(snapshots[0]?.messages.at(-1)?.content).toBe(words.join(''));
    expect(snapshots[0]).toMatchObject({ streaming: true, status: 'Writing the reply' });
  });

  it('ends a burst that carries chat.done on the stored reply, after the draft it grew', async () => {
    const { snapshots } = await run(
      [
        ack,
        delta('E'),
        delta('cho'),
        { type: 'chat.done', requestId: 'req-1', assistantMessage: reply },
      ],
      true,
    );
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]?.messages.at(-1)?.content).toBe('Echo');
    expect(snapshots[1]?.messages).toEqual([hello, reply]);
    expect(snapshots[1]?.streaming).toBeUndefined();
  });

  it('drops the draft when the turn fails or ends without a reply', async () => {
    const failedTurn = await run([
      ack,
      delta('Ec'),
      { type: 'chat.error', requestId: 'req-1', message: 'The model provider failed' },
    ]);
    expect(failedTurn.failed).toBe(true);
    expect(failedTurn.snapshots.at(-1)?.messages).toEqual([hello]);

    TestBed.resetTestingModule();
    const cut = await run([ack, delta('Ec')]);
    expect(cut.failed).toBe(false);
    expect(cut.snapshots.at(-1)?.messages).toEqual([hello]);
  });

  it('fails a stream that goes silent, so a killed session cannot leave its turn stuck', async () => {
    const endpoint = new StreamingEndpoint();
    endpoint.events = [ack];
    endpoint.hang = true;
    TestBed.configureTestingModule({
      providers: [
        BotsGatewayAdapter,
        { provide: GatewayEndpoint, useValue: endpoint },
        { provide: STREAM_IDLE_MS, useValue: 25 },
      ],
    });
    const error = await new Promise<unknown>((resolve, reject) => {
      const guard = setTimeout(() => reject(new Error('the silent stream never timed out')), 2_000);
      TestBed.inject(BotsGatewayAdapter)
        .send(botId, 'hello')
        .subscribe({
          next: () => undefined,
          error: (value: unknown) => {
            clearTimeout(guard);
            resolve(value);
          },
          complete: () => {
            clearTimeout(guard);
            reject(new Error('the silent stream completed instead of failing'));
          },
        });
    });
    expect(error).toBeInstanceOf(GatewayRequestError);
    expect((error as Error).message).toBe('The reply stream stopped');
  });

  it('keeps the messages it already stored when the turn fails or the stream is cut', async () => {
    const first: ChatMessage = {
      ...reply,
      id: '33333333-4444-4555-8666-777777777777',
      content: 'Reading it now.',
      createdAt: '2026-11-07T10:00:01.000Z',
    };
    const failedTurn = await run([
      ack,
      delta('Reading it now.'),
      { type: 'chat.message', requestId: 'req-1', message: first },
      delta('Pa'),
      { type: 'chat.error', requestId: 'req-1', message: 'The model provider failed' },
    ]);
    expect(failedTurn.failed).toBe(true);
    expect(failedTurn.snapshots.at(-1)?.messages).toEqual([hello, first]);

    TestBed.resetTestingModule();
    const cut = await run([
      ack,
      delta('Reading it now.'),
      { type: 'chat.message', requestId: 'req-1', message: first },
      delta('Pa'),
    ]);
    expect(cut.failed).toBe(false);
    expect(cut.snapshots.at(-1)?.messages).toEqual([hello, first]);
  });

  it('keeps an earlier message and starts a fresh draft, the turn still running', async () => {
    const first: ChatMessage = {
      ...reply,
      id: '33333333-4444-4555-8666-777777777777',
      content: 'Reading it now.',
      createdAt: '2026-11-07T10:00:01.000Z',
    };
    const { snapshots } = await run([
      ack,
      delta('Reading it now.'),
      { type: 'chat.message', requestId: 'req-1', message: first },
      delta('Patch written.'),
      { type: 'chat.done', requestId: 'req-1', assistantMessage: reply },
    ]);
    expect(snapshots.map((snapshot) => snapshot.messages)).toEqual([
      [hello],
      [hello, expect.objectContaining({ content: 'Reading it now.' })],
      [hello, first],
      [hello, first, expect.objectContaining({ content: 'Patch written.' })],
      [hello, first, reply],
    ]);
    expect(snapshots[2]?.streaming).toBe(true);
    expect(snapshots[2]?.draftId).toBeNull();
    expect(snapshots.at(-1)?.streaming).toBeUndefined();
  });

  it('turns a tagging reply into its stored row while the tagged bot answers', async () => {
    const { snapshots } = await run([
      ack,
      delta(reply.content),
      { type: 'chat.message', requestId: 'req-1', message: reply },
      { type: 'chat.status', requestId: 'req-1', status: 'Asking Nimbus', kind: 'tool' },
      { type: 'chat.done', requestId: 'req-1', assistantMessage: reply },
    ]);
    const asking = snapshots.find((snapshot) => snapshot.status === 'Asking Nimbus');
    expect(asking?.messages).toEqual([hello, reply]);
    expect(asking?.draftId).toBeNull();
    expect(asking?.streaming).toBe(true);
    expect(snapshots.at(-1)?.messages).toEqual([hello, reply]);
  });
});

describe('on-demand companion preferences', () => {
  it('only responds to a challenge in the current mascot conversation and omits the connection book and credentials', async () => {
    const nonce = crypto.randomUUID();
    const sent: unknown[] = [];
    const endpoint = Object.assign(new StreamingEndpoint(), {
      baseUrl: () => 'https://current.invalid',
      put: async (...args: unknown[]) => {
        sent.push(args);
      },
    });
    endpoint.events = [
      ack,
      { type: 'chat.preferences', area: 'general', nonce, requestId: 'another' },
      { type: 'chat.preferences', area: 'servers', nonce, requestId: 'req-1' },
      { type: 'chat.preferences', area: 'general', nonce: crypto.randomUUID(), requestId: 'req-1' },
      { type: 'chat.done', requestId: 'req-1', assistantMessage: reply },
    ];
    TestBed.configureTestingModule({
      providers: [
        BotsGatewayAdapter,
        { provide: GatewayEndpoint, useValue: endpoint },
        {
          provide: GatewayConnection,
          useValue: {
            activeId: () => 'a',
            connections: () => [
              { id: 'a', name: 'Maison', url: 'https://current.invalid' },
              { id: 'b', name: 'Secret', url: 'https://other.invalid' },
            ],
          },
        },
      ],
    });
    const send = () =>
      new Promise<void>((resolve, reject) =>
        TestBed.inject(BotsGatewayAdapter)
          .send(botId, 'hello', undefined, 'req-1')
          .subscribe({ complete: resolve, error: reject }),
      );
    await send();
    expect(sent).toEqual([]);
    TestBed.inject(HomeViewState).onStage.set({ botId, place: null });
    await send();
    expect(endpoint.bodies[1]).toEqual({
      content: 'hello',
      requestId: 'req-1',
      clientPreferences: true,
    });
    expect(sent[0]).toEqual([
      '/v1/companion/preferences/' + nonce,
      { area: 'servers', data: { alias: 'Maison' } },
      'error',
    ]);
    expect(sent[1]).toMatchObject([
      expect.any(String),
      { area: 'general', data: { theme: expect.any(String), interfaceSize: expect.any(Number) } },
      'error',
    ]);
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toMatch(/Secret|invalid|token/i);
  });
});

describe('streamed approval settlement', () => {
  it('clears latched pendingApproval on approval.settled before chat.done and keeps sibling parallel approvals', async () => {
    const first = {
      id: '11111111-2222-4333-8444-555555555551',
      botId,
      action: 'write_file',
      riskLevel: 'high' as const,
      argsSummary: 'first.txt',
      status: 'pending' as const,
      createdAt: '2026-11-03T21:00:00.000Z',
      expiresAt: '2026-11-03T21:01:00.000Z',
      decidedAt: null,
    };
    const second = {
      ...first,
      id: '11111111-2222-4333-8444-555555555552',
      argsSummary: 'second.txt',
    };
    const endpoint = new StreamingEndpoint();
    endpoint.events = [
      ack,
      { type: 'approval.required', requestId: 'req-1', approval: first },
      { type: 'approval.required', requestId: 'req-1', approval: second },
      {
        type: 'approval.settled',
        requestId: 'req-1',
        approvalId: first.id,
        botId,
        status: 'approved',
        decidedAt: '2026-11-03T21:00:10.000Z',
      },
      { type: 'chat.status', requestId: 'req-1', status: 'Still working' },
      {
        type: 'approval.settled',
        requestId: 'req-1',
        approvalId: second.id,
        botId,
        status: 'expired',
        decidedAt: '2026-11-03T21:01:00.000Z',
      },
      { type: 'chat.delta', requestId: 'req-1', delta: 'Done.' },
      { type: 'chat.done', requestId: 'req-1', assistantMessage: reply },
    ];
    TestBed.configureTestingModule({
      providers: [BotsGatewayAdapter, { provide: GatewayEndpoint, useValue: endpoint }],
    });
    const snapshots = await new Promise<
      {
        pendingApproval: { id: string } | null;
        pendingApprovals?: readonly { id: string }[];
        settledApprovalIds?: readonly string[];
      }[]
    >((resolve, reject) => {
      const seen: {
        pendingApproval: { id: string } | null;
        pendingApprovals?: readonly { id: string }[];
        settledApprovalIds?: readonly string[];
      }[] = [];
      TestBed.inject(BotsGatewayAdapter)
        .send(botId, 'hello', undefined, 'req-1')
        .subscribe({
          next: (snap) => seen.push(snap),
          complete: () => resolve(seen),
          error: reject,
        });
    });
    const last = snapshots.at(-1);
    expect(last?.pendingApproval).toBeNull();
    expect(last?.pendingApprovals).toEqual([]);
    expect(last?.settledApprovalIds).toEqual([first.id, second.id]);
    // After both settled, the delta snapshot must have pendingApproval === null.
    const deltaSnap = snapshots.find(
      (snap) => snap.settledApprovalIds?.length === 2 && snap.pendingApproval === null,
    );
    expect(deltaSnap).toBeDefined();
  });
});
