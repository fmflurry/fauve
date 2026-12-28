import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AgentLogin, ProviderUsage } from '@fauve/shared';
import { Subject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { ProviderUsageFacade } from '@/modules/bots/application/facades/provider-usage.facade';
import { LoadProviderUsageUseCase } from '@/modules/bots/application/use-cases/load-provider-usage.use-case';
import { ProviderSignInUseCase } from '@/modules/bots/application/use-cases/provider-sign-in.use-case';
import { OAuthLoopback } from '@/modules/bots/infrastructure/adapters/oauth-loopback';

const usage: ProviderUsage[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    state: 'ok',
    windows: [{ id: '5h', usedPercent: 4, resetsAt: null }],
    message: null,
    canSignIn: false,
  },
];

class FakeUsageUseCase {
  readonly requests: Array<{ fresh: boolean; answer: Subject<ProviderUsage[]> }> = [];

  execute(fresh = false) {
    const answer = new Subject<ProviderUsage[]>();
    this.requests.push({ fresh, answer });
    return answer.asObservable();
  }
}

class FakeSignInUseCase {
  readonly calls: string[] = [];
  readonly starts: Subject<AgentLogin>[] = [];
  readonly finished = new Subject<void>();
  readonly waits: Subject<void>[] = [];

  get waited(): Subject<void> {
    const last = this.waits.at(-1);
    if (last === undefined) {
      throw new Error('no wait yet');
    }
    return last;
  }

  get started(): Subject<AgentLogin> {
    const last = this.starts.at(-1);
    if (last === undefined) {
      throw new Error('no start yet');
    }
    return last;
  }

  start(agent: string) {
    this.calls.push(`start ${agent}`);
    const answer = new Subject<AgentLogin>();
    this.starts.push(answer);
    return answer.asObservable();
  }

  finish(agent: string, code: string) {
    this.calls.push(`finish ${agent} ${code}`);
    return this.finished.asObservable();
  }

  wait(agent: string) {
    this.calls.push(`wait ${agent}`);
    const answer = new Subject<void>();
    this.waits.push(answer);
    return answer.asObservable();
  }

  cancel(agent: string) {
    this.calls.push(`cancel ${agent}`);
    return new Subject<void>().asObservable();
  }
}

const tokenRead = () => Promise.resolve();

function setup(prepare: () => Promise<void> = () => Promise.resolve()) {
  const useCase = new FakeUsageUseCase();
  const signIns = new FakeSignInUseCase();
  const connection = { activeId: signal('server-a'), prepare };
  TestBed.configureTestingModule({
    providers: [
      ProviderUsageFacade,
      ProviderSignInFacade,
      { provide: LoadProviderUsageUseCase, useValue: useCase },
      { provide: ProviderSignInUseCase, useValue: signIns },
      { provide: GatewayConnection, useValue: connection },
    ],
  });
  return { facade: TestBed.inject(ProviderUsageFacade), useCase, connection, signIns };
}

describe('ProviderUsageFacade', () => {
  it('reads once, then keeps the answer until a refresh asks for a fresh read', async () => {
    const { facade, useCase } = setup();
    facade.load();
    await tokenRead();
    expect(facade.loading()).toBe(true);
    expect(useCase.requests.map((request) => request.fresh)).toEqual([false]);
    useCase.requests[0]!.answer.next(usage);
    useCase.requests[0]!.answer.complete();
    expect(facade.providers()).toEqual(usage);
    expect(facade.loading()).toBe(false);

    facade.load();
    await tokenRead();
    expect(useCase.requests).toHaveLength(1);

    facade.refresh();
    expect(useCase.requests.map((request) => request.fresh)).toEqual([false, true]);
  });

  it('reads again on reload, without asking the host to drop its cache', async () => {
    const { facade, useCase } = setup();
    facade.reload();
    await tokenRead();
    expect(useCase.requests.map((request) => request.fresh)).toEqual([false]);
    facade.reload();
    await tokenRead();
    expect(useCase.requests).toHaveLength(1);
    useCase.requests[0]!.answer.next(usage);
    useCase.requests[0]!.answer.complete();

    facade.reload();
    expect(useCase.requests.map((request) => request.fresh)).toEqual([false, false]);
    expect(facade.providers()).toEqual(usage);
    expect(facade.loading()).toBe(true);
  });

  it('keeps its rows when a reload fails, and reads again on a reload after a first failure', async () => {
    const { facade, useCase } = setup();
    facade.reload();
    await tokenRead();
    useCase.requests[0]!.answer.error(new Error('Gateway unavailable'));
    expect(facade.error()).toBe('Gateway unavailable');

    facade.reload();
    await tokenRead();
    expect(useCase.requests.map((request) => request.fresh)).toEqual([false, false]);
    expect(facade.error()).toBeNull();
    useCase.requests[1]!.answer.next(usage);
    useCase.requests[1]!.answer.complete();

    facade.reload();
    useCase.requests[2]!.answer.error(new Error('Gateway unavailable'));
    expect(facade.providers()).toEqual(usage);
    expect(facade.error()).toBe('Gateway unavailable');
    expect(facade.loading()).toBe(false);
  });

  it('keeps its rows when a refresh fails, and retries after a first failure', async () => {
    const { facade, useCase } = setup();
    facade.load();
    await tokenRead();
    useCase.requests[0]!.answer.error(new Error('Gateway unavailable'));
    expect(facade.error()).toBe('Gateway unavailable');
    expect(facade.loading()).toBe(false);
    expect(facade.providers()).toEqual([]);

    facade.load();
    await tokenRead();
    expect(useCase.requests).toHaveLength(2);
    useCase.requests[1]!.answer.next(usage);
    useCase.requests[1]!.answer.complete();

    facade.refresh();
    useCase.requests[2]!.answer.error(new Error('Gateway unavailable'));
    expect(facade.providers()).toEqual(usage);
    expect(facade.error()).toBe('Gateway unavailable');
  });

  it('drops the old server’s usage when the active server changes', async () => {
    const { facade, useCase, connection } = setup();
    facade.load();
    await tokenRead();
    useCase.requests[0]!.answer.next(usage);
    useCase.requests[0]!.answer.complete();
    expect(facade.providers()).toEqual(usage);

    connection.activeId.set('server-b');
    TestBed.tick();
    await tokenRead();

    expect(facade.providers()).toEqual([]);
    expect(useCase.requests).toHaveLength(2);
  });

  it('drops a late answer from the server it left', async () => {
    const { facade, useCase, connection } = setup();
    facade.load();
    await tokenRead();
    connection.activeId.set('server-b');
    TestBed.tick();
    await tokenRead();
    expect(useCase.requests).toHaveLength(2);

    useCase.requests[0]!.answer.next(usage);
    useCase.requests[0]!.answer.complete();
    expect(facade.providers()).toEqual([]);

    useCase.requests[1]!.answer.next(usage);
    useCase.requests[1]!.answer.complete();
    expect(facade.providers()).toEqual(usage);
  });

  it('reset clears the answer and makes the next load read again', async () => {
    const { facade, useCase } = setup();
    facade.load();
    await tokenRead();
    useCase.requests[0]!.answer.next(usage);
    useCase.requests[0]!.answer.complete();

    facade.reset();
    expect(facade.providers()).toEqual([]);
    facade.load();
    await tokenRead();
    expect(useCase.requests).toHaveLength(2);
  });

  it('waits for the saved token before the first read, so a launch is not refused', async () => {
    let tokenLoaded = () => {};
    const { facade, useCase } = setup(
      () =>
        new Promise<void>((resolve) => {
          tokenLoaded = resolve;
        }),
    );
    facade.load();
    expect(facade.loading()).toBe(true);
    expect(facade.error()).toBeNull();
    expect(useCase.requests).toHaveLength(0);

    facade.load();
    facade.refresh();
    tokenLoaded();
    await tokenRead();
    expect(useCase.requests.map((request) => request.fresh)).toEqual([false]);

    useCase.requests[0]!.answer.next(usage);
    expect(facade.providers()).toEqual(usage);
    expect(facade.loading()).toBe(false);
  });

  it('drops a first read whose server was left while the token was read', async () => {
    let tokenLoaded = () => {};
    const { facade, useCase } = setup(
      () =>
        new Promise<void>((resolve) => {
          tokenLoaded = resolve;
        }),
    );
    facade.load();
    facade.reset();
    expect(facade.loading()).toBe(false);
    tokenLoaded();
    await tokenRead();
    expect(useCase.requests).toHaveLength(0);
  });

  it('still asks when the token could not be prepared, so the gateway’s reason shows', async () => {
    const { facade, useCase } = setup(() => Promise.reject(new Error('keychain')));
    facade.load();
    await tokenRead();
    expect(useCase.requests).toHaveLength(1);
  });

  it('signs a provider in: the host gives the page, the code finishes, and the usage is read fresh', () => {
    const { facade, useCase, signIns } = setup();
    facade.startSignIn('claude');
    expect(facade.signIn()).toEqual({
      agent: 'claude',
      phase: 'starting',
      url: null,
      needsCode: true,
      error: null,
    });
    signIns.started.next({ url: 'https://claude.com/cai/oauth/authorize', needsCode: true });
    expect(facade.signIn()).toMatchObject({
      phase: 'waiting',
      url: 'https://claude.com/cai/oauth/authorize',
    });
    facade.submitCode('  ');
    expect(signIns.calls).toEqual(['start claude']);
    facade.submitCode(' code#state ');
    expect(facade.signIn()?.phase).toBe('finishing');
    signIns.finished.complete();
    expect(facade.signIn()).toBeNull();
    expect(signIns.calls).toEqual(['start claude', 'finish claude code#state']);
    expect(useCase.requests.at(-1)?.fresh).toBe(true);
  });

  it('keeps the page and says why when the code is refused, and cancels on the host', () => {
    const { facade, signIns } = setup();
    facade.startSignIn('claude');
    signIns.started.next({ url: 'https://claude.com/cai/oauth/authorize', needsCode: true });
    facade.submitCode('bad#state');
    signIns.finished.error(new Error("Login failed: That code wasn't accepted."));
    expect(facade.signIn()).toEqual({
      agent: 'claude',
      phase: 'waiting',
      url: 'https://claude.com/cai/oauth/authorize',
      needsCode: true,
      error: "Login failed: That code wasn't accepted.",
    });
    facade.cancelSignIn();
    expect(facade.signIn()).toBeNull();
    expect(signIns.calls.at(-1)).toBe('cancel claude');
  });

  it('says why the host could not start the sign-in', () => {
    const { facade, signIns } = setup();
    facade.startSignIn('claude');
    signIns.started.error(new Error('claude-agent-acp printed no sign-in page'));
    expect(facade.signIn()).toEqual({
      agent: 'claude',
      phase: 'waiting',
      url: null,
      needsCode: true,
      error: 'claude-agent-acp printed no sign-in page',
    });
  });

  it('drops a late page from a start that was cancelled and started again', () => {
    const { facade, signIns } = setup();
    facade.startSignIn('claude');
    facade.cancelSignIn();
    facade.startSignIn('claude');
    signIns.starts[0]?.next({ url: 'https://claude.com/cai/oauth/authorize?old', needsCode: true });
    expect(facade.signIn()).toMatchObject({ phase: 'starting', url: null });
    signIns.starts[1]?.next({ url: 'https://claude.com/cai/oauth/authorize?new', needsCode: true });
    expect(facade.signIn()).toMatchObject({
      phase: 'waiting',
      url: 'https://claude.com/cai/oauth/authorize?new',
    });
  });

  it("stops another provider's waiting sign-in on the host when one starts", () => {
    const { facade, signIns } = setup();
    facade.startSignIn('claude');
    facade.startSignIn('codex');
    expect(signIns.calls).toEqual(['start claude', 'cancel claude', 'start codex']);
  });

  it('signs Mistral Vibe in with no code: Done asks the host to wait, then reads the usage', () => {
    const { facade, useCase, signIns } = setup();
    facade.startSignIn('vibe');
    signIns.started.next({ url: 'https://console.mistral.ai/vibe/sign-in', needsCode: false });
    expect(facade.signIn()).toEqual({
      agent: 'vibe',
      phase: 'waiting',
      url: 'https://console.mistral.ai/vibe/sign-in',
      needsCode: false,
      error: null,
    });
    facade.submitCode('code#state');
    expect(signIns.calls).toEqual(['start vibe']);
    facade.confirmSignIn();
    expect(facade.signIn()?.phase).toBe('finishing');
    signIns.waited.error(new Error('The sign-in is not finished yet'));
    expect(facade.signIn()).toMatchObject({
      phase: 'waiting',
      error: 'The sign-in is not finished yet',
    });
    facade.confirmSignIn();
    signIns.waited.complete();
    expect(facade.signIn()).toBeNull();
    expect(signIns.calls).toEqual(['start vibe', 'wait vibe', 'wait vibe']);
    expect(useCase.requests.at(-1)?.fresh).toBe(true);
  });

  it('keeps the device code for display only until the host confirms sign-in', () => {
    const { facade, signIns } = setup();
    facade.startSignIn('vibe');
    signIns.started.next({
      url: 'https://auth.mistral.ai/device',
      userCode: 'ABCD-EFGH',
      needsCode: false,
    });
    expect(facade.signIn()?.userCode).toBe('ABCD-EFGH');
    facade.confirmSignIn();
    signIns.waited.complete();
    expect(signIns.calls).toEqual(['start vibe', 'wait vibe']);
    expect(facade.signIn()).toBeNull();
  });

  it('never waits for a sign-in that takes a code', () => {
    const { facade, signIns } = setup();
    facade.startSignIn('claude');
    signIns.started.next({ url: 'https://claude.com/cai/oauth/authorize', needsCode: true });
    facade.confirmSignIn();
    expect(signIns.calls).toEqual(['start claude']);
  });

  it('automatically captures and forwards a loopback callback on a remote Tauri client', async () => {
    let resolveCapture: ((url: string) => void) | null = null;
    const capturedCalls: Array<{ port: number; path: string; state?: string }> = [];
    let cancelled = 0;
    const loopback = {
      available: () => true,
      capture: (port: number, path: string, state?: string) => {
        capturedCalls.push({ port, path, ...(state === undefined ? {} : { state }) });
        return new Promise<string>((resolve) => {
          resolveCapture = resolve;
        });
      },
      cancelCapture: () => {
        cancelled += 1;
      },
    };
    const useCase = new FakeUsageUseCase();
    const signIns = new FakeSignInUseCase();
    const connection = {
      activeId: signal('server-a'),
      url: signal('https://mac-mini.tailnet.ts.net:4937'),
      prepare: () => Promise.resolve(),
    };
    TestBed.configureTestingModule({
      providers: [
        ProviderUsageFacade,
        ProviderSignInFacade,
        { provide: LoadProviderUsageUseCase, useValue: useCase },
        { provide: ProviderSignInUseCase, useValue: signIns },
        { provide: GatewayConnection, useValue: connection },
        { provide: OAuthLoopback, useValue: loopback },
      ],
    });
    const facade = TestBed.inject(ProviderUsageFacade);
    facade.startSignIn('vibe');
    signIns.started.next({
      url: 'https://console.mistral.ai/vibe/sign-in?redirect_uri=http%3A%2F%2F127.0.0.1%3A8766%2Fcallback&state=st1',
      needsCode: false,
    });
    expect(capturedCalls).toEqual([{ port: 8766, path: '/callback' }]);
    resolveCapture!('http://127.0.0.1:8766/callback?code=ory_ac_123&state=st1');
    await Promise.resolve();
    expect(facade.signIn()?.phase).toBe('finishing');
    expect(signIns.calls).toEqual([
      'start vibe',
      'finish vibe http://127.0.0.1:8766/callback?code=ory_ac_123&state=st1',
    ]);
    signIns.finished.complete();
    expect(facade.signIn()).toBeNull();
    expect(cancelled).toBeGreaterThanOrEqual(1);
  });
});
