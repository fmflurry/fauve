import {
  fallbackAgentIds,
  providerFallbacksMax,
  type FallbackAgentId,
  type ProviderFallbackEntry,
} from '@fauve/shared';

export function changedEntry(
  list: readonly ProviderFallbackEntry[],
  index: number,
  change:
    | { readonly agent: string }
    | { readonly model: string | null }
    | { readonly effort: string | null },
): ProviderFallbackEntry[] {
  const entry = list[index];
  if (entry === undefined) {
    return [...list];
  }
  const next: ProviderFallbackEntry =
    'agent' in change
      ? { agent: change.agent, model: null, effort: null }
      : 'model' in change
        ? { ...entry, model: change.model, effort: null }
        : { ...entry, effort: change.effort };
  return list.map((current, at) => (at === index ? next : current));
}

export function movedEntry(
  list: readonly ProviderFallbackEntry[],
  index: number,
  by: -1 | 1,
): ProviderFallbackEntry[] {
  const target = index + by;
  const entry = list[index];
  const other = list[target];
  if (entry === undefined || other === undefined) {
    return [...list];
  }
  return list.map((current, at) => (at === index ? other : at === target ? entry : current));
}

export function removedEntry(
  list: readonly ProviderFallbackEntry[],
  index: number,
): ProviderFallbackEntry[] {
  return list.filter((_, at) => at !== index);
}

export function addedEntry(
  list: readonly ProviderFallbackEntry[],
  agents: readonly string[],
): ProviderFallbackEntry[] {
  const agent = agents.find((id) => !list.some((entry) => entry.agent === id)) ?? agents[0];
  if (agent === undefined || list.length >= providerFallbacksMax) {
    return [...list];
  }
  return [...list, { agent, model: null, effort: null }];
}

export function fallbackRequest(
  list: readonly ProviderFallbackEntry[],
): { agent: FallbackAgentId; model: string | null; effort: string | null }[] {
  return list.flatMap((entry) => {
    const agent = fallbackAgentIds.find((id) => id === entry.agent);
    return agent === undefined ? [] : [{ agent, model: entry.model, effort: entry.effort }];
  });
}

export function defaultFallbackList(
  defaultAgent: string | null,
  installed: readonly string[],
  ownAgent: string | null,
): ProviderFallbackEntry[] {
  const order = [defaultAgent, ...fallbackAgentIds.filter((id) => id !== defaultAgent)];
  return order
    .filter((id): id is string => id !== null && id !== ownAgent && installed.includes(id))
    .map((agent) => ({ agent, model: null, effort: null }));
}
