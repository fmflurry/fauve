import { fallbackAgentIds } from '@fauve/shared';
import { AgentUnavailableError, LastingProviderError } from './provider-retry.js';

export type FallbackEntry = {
  readonly agent: string;
  readonly model: string | null;
  readonly effort: string | null;
};

type InstalledAgent = { readonly id: string; readonly installed: boolean };

export function defaultFallbacks(
  failed: string | null,
  defaultAgent: string | null,
  agents: readonly InstalledAgent[],
): FallbackEntry[] {
  const ready = new Set(agents.filter((agent) => agent.installed).map((agent) => agent.id));
  const order = [defaultAgent, ...fallbackAgentIds.filter((id) => id !== defaultAgent)];
  return order
    .filter(
      (id): id is string =>
        id !== null &&
        id !== failed &&
        ready.has(id) &&
        (fallbackAgentIds as readonly string[]).includes(id),
    )
    .map((agent) => ({ agent, model: null, effort: null }));
}

export function serverFallbacks(
  stored: {
    readonly providerFallbacks?: readonly FallbackEntry[] | null;
    readonly providerFallback?: boolean | null;
  },
  onByDefault: boolean,
): readonly FallbackEntry[] | null {
  if (stored.providerFallbacks !== undefined && stored.providerFallbacks !== null) {
    return stored.providerFallbacks;
  }
  return (stored.providerFallback ?? onByDefault) ? null : [];
}

export function golemFallbacks(
  bot: {
    readonly providerFallback: boolean | null;
    readonly providerFallbacks: readonly FallbackEntry[] | null;
  },
  server: readonly FallbackEntry[] | null,
  options: { readonly shared: boolean; readonly defaults: () => readonly FallbackEntry[] },
): readonly FallbackEntry[] {
  if (bot.providerFallback === false || (options.shared && bot.providerFallback !== true)) {
    return [];
  }
  if (bot.providerFallbacks !== null) {
    return bot.providerFallbacks;
  }
  const serverOff = server !== null && server.length === 0;
  return server === null || (serverOff && bot.providerFallback === true)
    ? options.defaults()
    : server;
}

export type ProviderFallBack<T> = {
  readonly signal?: AbortSignal;
  readonly harmless: (chunk: T) => boolean;
  readonly onFallBack?: (error: unknown) => void;
};

export async function* fallBackBeforeOutput<T>(
  starts: Iterable<() => AsyncIterable<T>>,
  options: ProviderFallBack<T>,
): AsyncIterable<T> {
  const pending = starts[Symbol.iterator]();
  let current = pending.next();
  while (current.done !== true) {
    let acted = false;
    try {
      for await (const chunk of current.value()) {
        if (!options.harmless(chunk)) {
          acted = true;
        }
        yield chunk;
      }
      return;
    } catch (error) {
      const lasting =
        error instanceof LastingProviderError && !(error instanceof AgentUnavailableError);
      if (acted || lasting || options.signal?.aborted === true) {
        throw error;
      }
      options.onFallBack?.(error);
      current = pending.next();
      if (current.done === true) {
        throw error;
      }
    }
  }
}
