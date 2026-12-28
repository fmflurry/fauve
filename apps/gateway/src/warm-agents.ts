import type { AcpConnection } from './acp-connection.js';

export type WarmAgent = {
  readonly connection: AcpConnection;
  readonly key: string;
  readonly sessionId: string;
  readonly route: string;
  readonly init: unknown;
  readonly options: unknown;
  readonly modelSet: boolean;
  readonly effortSet: boolean;
  readonly preparedFor?: string | null;
};

export type WarmAgentsOptions = {
  readonly max: number;
  readonly idleMs: number;
  readonly maxAgeMs?: number;
  readonly routerMax?: number;
  readonly log?: (line: string) => void;
};

type Parked = WarmAgent & { readonly timer: NodeJS.Timeout; readonly forget: () => void };

export const defaultWarmMax = 3;
export const defaultWarmIdleMs = 15 * 60_000;
export const defaultWarmMaxAgeMs = 4 * 60 * 60_000;
const maxWarmCount = 8;
const maxWarmIdleSeconds = 24 * 60 * 60;

export function warmAgentsOptions(env: NodeJS.ProcessEnv): WarmAgentsOptions {
  const count = (raw: string | undefined, fallback: number): number => {
    const value = raw?.trim() ?? '';
    return /^\d{1,6}$/.test(value) ? Number(value) : fallback;
  };
  return {
    max: Math.min(count(env.FAUVE_AGENT_WARM_MAX, defaultWarmMax), maxWarmCount),
    idleMs:
      Math.min(
        count(env.FAUVE_AGENT_WARM_IDLE_SECONDS, defaultWarmIdleMs / 1000),
        maxWarmIdleSeconds,
      ) * 1000,
  };
}

export function sessionWarmKey(botId: string, sessionId: string): string {
  return `${botId}:${sessionId}`;
}

export const routerWarmSuffix = ':router';

export function routerWarmKey(botId: string): string {
  return `${botId}${routerWarmSuffix}`;
}

export function questionWarmKey(botId: string): string {
  return routerWarmKey(`${botId}:question`);
}

function isReserve(key: string): boolean {
  return key.endsWith(questionWarmKey(''));
}

export const defaultRouterWarmMax = 2;

function isRouter(key: string): boolean {
  return key.endsWith(routerWarmSuffix);
}

type PreparedWorker = {
  botId: string;
  key: string;
  connection: AcpConnection;
  ready: Promise<{ init: unknown; session?: unknown }>;
  timer: NodeJS.Timeout;
  forget: () => void;
};

export class WarmAgents {
  private spare?: PreparedWorker;

  get workerPid(): number | undefined {
    return this.spare?.connection.child.pid;
  }

  private refreshSpare({ connection, timer }: Pick<PreparedWorker, 'connection' | 'timer'>): void {
    const age = performance.now() - connection.startedAt;
    if (
      age + Math.min(this.options.idleMs, 30_000) <=
      (this.options.maxAgeMs ?? defaultWarmMaxAgeMs)
    )
      timer.refresh();
  }

  // One unused process across the host. A spare may own a blank tool-free session, never
  // MCP routes, prompts or permissions and never evicts a resumed conversation.
  async prepareWorker(
    botId: string,
    key: string,
    create: () => AcpConnection,
    initialize: Record<string, unknown>,
    blankSession?: Record<string, unknown>,
  ): Promise<void> {
    if (
      !this.enabled ||
      [...this.parked.keys()].filter((key) => !isRouter(key)).length >= this.options.max ||
      (this.options.maxAgeMs ?? defaultWarmMaxAgeMs) <= 0
    )
      return;
    const spare = this.spare;
    if (spare?.key === key && spare.botId === botId && spare.connection.alive) {
      this.refreshSpare(spare);
      await spare.ready;
      return;
    }
    this.dropWorker();
    const connection = create();
    const discard = () => {
      if (this.spare?.connection === connection) this.dropWorker();
    };
    const timer = setTimeout(
      discard,
      Math.min(this.options.idleMs, this.options.maxAgeMs ?? defaultWarmMaxAgeMs, 30_000),
    );
    timer.unref();
    const ready = connection.request('initialize', initialize).then(async (init) => ({
      init,
      session: blankSession ? await connection.request('session/new', blankSession) : undefined,
    }));
    this.spare = { botId, key, connection, timer, forget: connection.onClose(discard), ready };
    try {
      await ready;
    } catch (error) {
      discard();
      throw error;
    }
  }

  takeWorker(botId: string, key: string): Pick<PreparedWorker, 'connection' | 'ready'> | undefined {
    const worker = this.spare;
    if (!worker || worker.botId !== botId) return;
    if (worker.key !== key || !worker.connection.alive) {
      this.dropWorker();
      return;
    }
    // Transfer even an in-flight handshake. The turn now owns its timeout.
    this.releaseWorker(worker);
    return { connection: worker.connection, ready: worker.ready };
  }

  private dropWorker(): void {
    const worker = this.spare;
    if (!worker) return;
    this.releaseWorker(worker);
    worker.connection.stop();
  }

  private releaseWorker(worker: PreparedWorker): void {
    this.spare = undefined;
    clearTimeout(worker.timer);
    worker.forget();
  }

  private readonly parked = new Map<string, Parked>();
  private readonly preparing = new Map<string, { stop: AbortController; ready: Promise<void> }>();

  constructor(private readonly options: WarmAgentsOptions) {}

  get enabled(): boolean {
    return this.options.max > 0 && this.options.idleMs > 0;
  }

  async prepareRouter(key: string, open: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (!this.enabled) return;
    if (this.peek(key)) {
      if (isReserve(key)) this.refreshSpare(this.parked.get(key)!);
      return;
    }
    const pending = this.preparing.get(key);
    if (pending) return pending.ready;
    const max = this.options.routerMax ?? defaultRouterWarmMax;
    if (this.preparing.size >= max) return;
    if (
      isReserve(key) &&
      [...this.parked.keys()].filter(isRouter).length + this.preparing.size >= max
    )
      return;
    const stop = new AbortController();
    const ready = open(AbortSignal.any([stop.signal, AbortSignal.timeout(15_000)])).finally(() =>
      this.preparing.delete(key),
    );
    this.preparing.set(key, { stop, ready });
    return ready;
  }

  blankKey(botId: string): string {
    const extra = questionWarmKey(botId);
    return this.peek(extra) || this.preparing.has(extra) ? extra : routerWarmKey(botId);
  }

  async waitForRouter(key: string, signal?: AbortSignal): Promise<void> {
    const pending = this.preparing.get(key);
    if (!pending || signal?.aborted) return;
    await new Promise<void>((resolve) => {
      const finish = () => {
        signal?.removeEventListener('abort', finish);
        resolve();
      };
      signal?.addEventListener('abort', finish, { once: true });
      void pending.ready.then(finish, finish);
    });
  }

  peek(botId: string): WarmAgent | null {
    const parked = this.parked.get(botId);
    if (parked === undefined) {
      return null;
    }
    if (!parked.connection.alive) {
      this.drop(botId);
      return null;
    }
    return parked;
  }

  take(botId: string): WarmAgent | null {
    const parked = this.peek(botId);
    if (parked === null) {
      return null;
    }
    this.release(botId);
    return parked;
  }

  park(botId: string, agent: WarmAgent): void {
    const age = performance.now() - agent.connection.startedAt;
    if (
      !this.enabled ||
      !agent.connection.alive ||
      age > (this.options.maxAgeMs ?? defaultWarmMaxAgeMs)
    ) {
      agent.connection.retire();
      return;
    }
    this.drop(botId, true);
    const router = isRouter(botId);
    const max = router ? (this.options.routerMax ?? defaultRouterWarmMax) : this.options.max;
    for (;;) {
      const peers = [...this.parked.keys()].filter((key) => isRouter(key) === router);
      const oldest = peers.find(isReserve) ?? peers[0];
      if (!router && peers.length + 1 >= max) this.dropWorker();
      if (peers.length < max || oldest === undefined) {
        break;
      }
      if (isReserve(botId)) {
        agent.connection.retire();
        return;
      }
      this.drop(oldest, true);
    }
    agent.connection.handler = null;
    const idle = isReserve(botId)
      ? Math.min(this.options.idleMs, 30_000, (this.options.maxAgeMs ?? defaultWarmMaxAgeMs) - age)
      : this.options.idleMs;
    const timer = setTimeout(() => this.drop(botId, true), idle);
    timer.unref();
    const forget = agent.connection.onClose(() => {
      if (this.parked.get(botId)?.connection === agent.connection) {
        this.release(botId);
      }
    });
    this.parked.set(botId, { ...agent, timer, forget });
  }

  route(botId: string): string | undefined {
    return this.peek(botId)?.route;
  }

  clear(botId?: string): void {
    if (botId === undefined || this.spare?.botId === botId) this.dropWorker();
    for (const [key, pending] of this.preparing) {
      if (botId === undefined || key === botId || key.startsWith(`${botId}:`)) pending.stop.abort();
    }
    const keys = [...this.parked.keys()];
    for (const key of botId === undefined
      ? keys
      : keys.filter((parked) => parked === botId || parked.startsWith(`${botId}:`))) {
      this.drop(key);
    }
  }

  get size(): number {
    return this.parked.size;
  }

  private release(botId: string): void {
    const parked = this.parked.get(botId);
    if (parked !== undefined) {
      clearTimeout(parked.timer);
      parked.forget();
      this.parked.delete(botId);
    }
  }

  drop(botId: string, idle = false): void {
    const parked = this.parked.get(botId);
    if (parked !== undefined) {
      this.release(botId);
      if (idle) {
        parked.connection.retire();
      } else {
        parked.connection.stop();
      }
      this.options.log?.(`agent warm: bot=${botId} stopped`);
    }
  }
}
