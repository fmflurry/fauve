export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    timer.unref();
    if (signal.aborted) finish();
    else signal.addEventListener('abort', finish, { once: true });
  });
}

export class GatewayActivity {
  private requests = 0;
  private readonly sources: (() => boolean)[] = [];

  observe(busy: () => boolean): void {
    this.sources.push(busy);
  }

  track(task: Promise<unknown>): void {
    this.requests++;
    const done = () => {
      this.requests--;
    };
    void task.then(done, done);
  }

  busy(): boolean {
    return this.requests > 0 || this.sources.some((busy) => busy());
  }
}

export type IdleUpdate = {
  readonly runningSha: string;
  readonly activity: GatewayActivity;
  readonly signal: AbortSignal;
  readonly restart: () => void;
};

export async function waitForIdle(update: IdleUpdate): Promise<void> {
  update.signal.throwIfAborted();
  while (update.activity.busy()) {
    await pause(5000, update.signal);
    update.signal.throwIfAborted();
  }
}
