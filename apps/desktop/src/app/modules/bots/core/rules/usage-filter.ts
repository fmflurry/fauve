import { translate } from '@/core/i18n';
import { mascotAppearance, type BotAppearance } from '@fauve/shared';
import {
  isTokenUsageType,
  tokenUsageFilterGolemsMax,
  tokenUsageNoFilter,
  type TokenUsageFilter,
  type TokenUsageGolem,
  type TokenUsageType,
} from '@fauve/shared/token-usage';

export const usageFilterKey = 'fauve.usageFilter';

export const usageTypeOptions: readonly { readonly id: TokenUsageType; readonly label: string }[] =
  [
    {
      id: 'all',
      get label() {
        return translate('Both');
      },
    },
    {
      id: 'sessions',
      get label() {
        return translate('Sessions');
      },
    },
    {
      id: 'routines',
      get label() {
        return translate('Routines');
      },
    },
  ];

export function usageTypeLabel(type: TokenUsageType): string {
  return usageTypeOptions.find((option) => option.id === type)?.label ?? translate('Both');
}

export function toggleUsageGolem(golems: readonly string[], id: string): readonly string[] {
  if (golems.includes(id)) {
    return golems.filter((golem) => golem !== id);
  }
  return golems.length >= tokenUsageFilterGolemsMax ? golems : [...golems, id];
}

export function isUsageFiltered(filter: TokenUsageFilter): boolean {
  return filter.type !== 'all' || filter.golems.length > 0;
}

type Stored = {
  readonly type: TokenUsageType;
  readonly golems: Readonly<Record<string, readonly string[]>>;
};

function parse(raw: string | null): Stored {
  const empty: Stored = { type: 'all', golems: {} };
  if (raw === null) {
    return empty;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (typeof value !== 'object' || value === null) {
    return empty;
  }
  const record = value as { type?: unknown; golems?: unknown };
  const golems: Record<string, readonly string[]> = {};
  if (typeof record.golems === 'object' && record.golems !== null) {
    for (const [server, ids] of Object.entries(record.golems)) {
      if (Array.isArray(ids)) {
        const kept = ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
        golems[server] = [...new Set(kept)].slice(0, tokenUsageFilterGolemsMax);
      }
    }
  }
  return { type: isTokenUsageType(record.type) ? record.type : 'all', golems };
}

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readUsageFilter(
  server: string | null,
  from: KeyValueStorage | null = storage(),
): TokenUsageFilter {
  let raw: string | null;
  try {
    raw = from?.getItem(usageFilterKey) ?? null;
  } catch {
    return tokenUsageNoFilter;
  }
  const stored = parse(raw);
  return { type: stored.type, golems: server === null ? [] : (stored.golems[server] ?? []) };
}

export function writeUsageFilter(
  server: string | null,
  filter: TokenUsageFilter,
  to: KeyValueStorage | null = storage(),
): void {
  try {
    const stored = parse(to?.getItem(usageFilterKey) ?? null);
    const golems = { ...stored.golems };
    if (server !== null) {
      if (filter.golems.length === 0) {
        delete golems[server];
      } else {
        golems[server] = filter.golems;
      }
    }
    to?.setItem(usageFilterKey, JSON.stringify({ type: filter.type, golems }));
  } catch {
    // Private mode or a full disk: the filter holds for this visit only.
  }
}

export type UsageGolemChoice = {
  readonly id: string;
  readonly name: string;
  readonly appearance: BotAppearance | null;
  readonly color: string;
  readonly turns: number;
  readonly total: number | null;
  readonly share: number;
  readonly picked: boolean;
};

type KnownGolem = {
  readonly id: string;
  readonly name: string;
  readonly appearance: BotAppearance | null;
};

export function usageGolemChoices(
  byGolem: readonly TokenUsageGolem[],
  picked: readonly string[],
  known: readonly KnownGolem[],
): readonly UsageGolemChoice[] {
  const whole = byGolem.reduce((sum, row) => sum + (row.totalTokens ?? 0), 0);
  const look = (id: string, name: string) => {
    const bot = known.find((entry) => entry.id === id);
    const appearance = bot?.appearance ?? null;
    return {
      name: bot?.name ?? name,
      appearance,
      color: mascotAppearance(id, appearance).eyes,
    };
  };
  const rows: UsageGolemChoice[] = byGolem.map((row) => ({
    id: row.botId,
    ...look(row.botId, row.name),
    turns: row.turns,
    total: row.totalTokens,
    share: whole > 0 ? (row.totalTokens ?? 0) / whole : 0,
    picked: picked.includes(row.botId),
  }));
  for (const id of picked) {
    if (!rows.some((row) => row.id === id)) {
      rows.push({
        id,
        ...look(id, translate('An agent gone from this server')),
        turns: 0,
        total: 0,
        share: 0,
        picked: true,
      });
    }
  }
  return rows;
}

export function usageFilterSummary(
  filter: TokenUsageFilter,
  choices: readonly Pick<UsageGolemChoice, 'id' | 'name'>[],
): string | null {
  if (!isUsageFiltered(filter)) {
    return null;
  }
  const type =
    filter.type === 'all' ? translate('Sessions and routines') : usageTypeLabel(filter.type);
  const names = filter.golems.map(
    (id) => choices.find((choice) => choice.id === id)?.name ?? translate('an agent'),
  );
  return names.length === 0 ? translate('{0} · All agents', type) : `${type} · ${names.join(', ')}`;
}
