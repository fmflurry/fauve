export class LastingProviderError extends Error {}

export class AgentUnavailableError extends LastingProviderError {}

export class AgentMissingError extends AgentUnavailableError {}

export class AgentSignedOutError extends AgentUnavailableError {}

export type ProviderRetry<T> = {
  readonly attempts: number;
  readonly delayMs: number;
  readonly signal?: AbortSignal;
  readonly harmless: (chunk: T) => boolean;
  readonly onRetry?: (attempt: number, error: unknown) => void;
};

export async function* retryBeforeOutput<T>(
  start: () => AsyncIterable<T>,
  retry: ProviderRetry<T>,
): AsyncIterable<T> {
  for (let attempt = 1; ; attempt += 1) {
    let acted = false;
    try {
      for await (const chunk of start()) {
        if (!retry.harmless(chunk)) {
          acted = true;
        }
        yield chunk;
      }
      return;
    } catch (error) {
      const again =
        !acted &&
        attempt < retry.attempts &&
        retry.signal?.aborted !== true &&
        !(error instanceof LastingProviderError);
      if (!again) {
        throw error;
      }
      retry.onRetry?.(attempt, error);
      if (!(await pause(retry.delayMs, retry.signal))) {
        throw error;
      }
    }
  }
}

function pause(ms: number, signal: AbortSignal | undefined): Promise<boolean> {
  if (signal?.aborted === true) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve(ok);
    };
    const stop = (): void => done(false);
    const timer = setTimeout(() => done(true), ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}
