export type ParentWatchOptions = {
  readonly alive?: (pid: number) => boolean;
  readonly exit?: () => void;
  readonly everyMs?: number;
  readonly log?: (line: string) => void;
};

export function parentPid(env: NodeJS.ProcessEnv): number | null {
  const raw = env.FAUVE_PARENT_PID?.trim() ?? '';
  if (!/^\d{1,10}$/.test(raw)) {
    return null;
  }
  const pid = Number(raw);
  return pid > 1 ? pid : null;
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function watchParent(
  env: NodeJS.ProcessEnv,
  options: ParentWatchOptions = {},
): (() => void) | null {
  const pid = parentPid(env);
  if (pid === null) {
    return null;
  }
  const alive = options.alive ?? pidAlive;
  const exit = options.exit ?? (() => process.exit(0));
  const timer = setInterval(() => {
    if (!alive(pid)) {
      clearInterval(timer);
      options.log?.(`the app that started this gateway (pid ${pid}) is gone; exiting`);
      exit();
    }
  }, options.everyMs ?? 2000);
  timer.unref();
  return () => clearInterval(timer);
}
