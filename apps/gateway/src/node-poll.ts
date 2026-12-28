export type NodePoll = {
  readonly timer: NodeJS.Timeout;
  stop(): void;
};

export function createNodePoll(poll: () => Promise<unknown>, intervalMs = 5_000): NodePoll {
  const timer = setInterval(() => {
    void Promise.resolve(poll()).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Device node failed';
      process.stderr.write(`${message}\n`);
    });
  }, intervalMs);
  return {
    timer,
    stop() {
      clearInterval(timer);
    },
  };
}
