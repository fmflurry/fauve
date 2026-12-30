export type CloseableServer = {
  readonly listening: boolean;
  close(callback?: (err?: Error) => void): unknown;
  closeAllConnections?: () => void;
};

export type GracefulShutdownOptions = {
  readonly servers: () => readonly (CloseableServer | null | undefined)[];
  readonly onClose?: () => Promise<void> | void;
  readonly timeoutMs?: number;
  readonly exit?: (code: number) => void;
  readonly log?: (line: string) => void;
};

function closeServer(server: CloseableServer): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    try {
      server.close(() => resolve());
      server.closeAllConnections?.();
    } catch {
      resolve();
    }
  });
}

export function createGracefulShutdown(
  options: GracefulShutdownOptions,
): (reason: string) => Promise<void> {
  const timeoutMs = options.timeoutMs ?? 4_000;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let inflight: Promise<void> | null = null;

  return (reason: string): Promise<void> => {
    if (inflight !== null) {
      return inflight;
    }
    options.log?.(`shutting down (${reason})`);
    inflight = (async () => {
      let exited = false;
      const finish = (code: number): void => {
        if (exited) {
          return;
        }
        exited = true;
        exit(code);
      };
      const timer = setTimeout(() => {
        options.log?.(`shutdown timed out after ${timeoutMs}ms; exiting`);
        finish(0);
      }, timeoutMs);
      timer.unref();
      try {
        const active = options
          .servers()
          .filter((server): server is CloseableServer => server !== null && server !== undefined);
        await Promise.allSettled(active.map(closeServer));
        if (options.onClose) {
          try {
            await options.onClose();
          } catch (error: unknown) {
            options.log?.(
              `shutdown cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      } finally {
        clearTimeout(timer);
        finish(0);
      }
    })();
    return inflight;
  };
}
