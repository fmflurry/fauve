import type { BotLayout } from '@fauve/shared';
import type { Bot } from '@/modules/bots/core/models/bot.model';
import { matchesName, searchWords } from '@/modules/bots/core/rules/name-search';

export type ListKey = 'pinned' | 'ungrouped' | `section:${string}`;

export type BotSection = {
  name: string;
  bots: Bot[];
};

export type SidebarView = {
  pinned: Bot[];
  ungrouped: Bot[];
  sections: BotSection[];
};

export function sectionKey(name: string): ListKey {
  return `section:${name}`;
}

export function layoutOf(bots: readonly Bot[], sections: readonly string[]): BotLayout {
  const names: string[] = [];
  for (const name of [
    ...sections,
    ...bots.flatMap((bot) => (bot.group === null ? [] : [bot.group])),
  ]) {
    if (!names.some((known) => sameName(known, name))) {
      names.push(name);
    }
  }
  const ordered = [...bots].sort((left, right) => left.position - right.position);
  const ids = (keep: (bot: Bot) => boolean) => ordered.filter(keep).map((bot) => bot.id);
  return {
    pinned: ids((bot) => bot.pinned),
    ungrouped: ids((bot) => !bot.pinned && bot.group === null),
    sections: names.map((name) => ({
      name,
      botIds: ids((bot) => !bot.pinned && bot.group !== null && sameName(bot.group, name)),
    })),
  };
}

export function sidebarBots(
  bots: readonly Bot[],
  sections: readonly string[],
  query: string,
): SidebarView {
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  const pick = (ids: readonly string[]) =>
    ids
      .map((id) => byId.get(id))
      .filter((bot): bot is Bot => bot !== undefined)
      .filter((bot) => matchesName(bot.name, query));
  const layout = layoutOf(bots, sections);
  return {
    pinned: pick(layout.pinned),
    ungrouped: pick(layout.ungrouped),
    sections: layout.sections
      .map((section) => ({ name: section.name, bots: pick(section.botIds) }))
      .filter((section) => searchWords(query).length === 0 || section.bots.length > 0),
  };
}

export function listIds(layout: BotLayout, key: ListKey): readonly string[] {
  if (key === 'pinned') {
    return layout.pinned;
  }
  if (key === 'ungrouped') {
    return layout.ungrouped;
  }
  return layout.sections.find((section) => section.name === key.slice(8))?.botIds ?? [];
}

export function listOf(layout: BotLayout, botId: string): ListKey | null {
  if (layout.pinned.includes(botId)) {
    return 'pinned';
  }
  if (layout.ungrouped.includes(botId)) {
    return 'ungrouped';
  }
  const section = layout.sections.find((entry) => entry.botIds.includes(botId));
  return section === undefined ? null : sectionKey(section.name);
}

export function moveBot(layout: BotLayout, botId: string, to: ListKey, index: number): BotLayout {
  const without = (ids: readonly string[]) => ids.filter((id) => id !== botId);
  const into = (key: ListKey, ids: readonly string[]) => {
    const kept = without(ids);
    if (key !== to) {
      return kept;
    }
    const at = Math.max(0, Math.min(index, kept.length));
    return [...kept.slice(0, at), botId, ...kept.slice(at)];
  };
  return {
    pinned: into('pinned', layout.pinned),
    ungrouped: into('ungrouped', layout.ungrouped),
    sections: layout.sections.map((section) => ({
      name: section.name,
      botIds: into(sectionKey(section.name), section.botIds),
    })),
  };
}

/**
 * A drop counts the rows that were on screen, and the list can have changed since: the golem goes
 * under the nearest row above the drop that is still there.
 */
export function dropIndex(
  shown: readonly string[],
  now: readonly string[],
  botId: string,
  index: number,
): number {
  const others = (ids: readonly string[]) => ids.filter((id) => id !== botId);
  const rows = others(now);
  const above = others(shown)
    .slice(0, index)
    .filter((id) => rows.includes(id))
    .at(-1);
  return above === undefined ? 0 : rows.indexOf(above) + 1;
}

export function homeOf(layout: BotLayout, bot: Bot): ListKey {
  const section = layout.sections.find(
    (entry) => bot.group !== null && sameName(entry.name, bot.group),
  );
  return section === undefined ? 'ungrouped' : sectionKey(section.name);
}

export function stepBot(layout: BotLayout, botId: string, delta: -1 | 1): BotLayout | null {
  const key = listOf(layout, botId);
  if (key === null) {
    return null;
  }
  const index = listIds(layout, key).indexOf(botId) + delta;
  if (index < 0 || index >= listIds(layout, key).length) {
    return null;
  }
  return moveBot(layout, botId, key, index);
}

export function addSection(layout: BotLayout, name: string): BotLayout | null {
  if (layout.sections.some((section) => sameName(section.name, name))) {
    return null;
  }
  return { ...layout, sections: [...layout.sections, { name, botIds: [] }] };
}

export function renameSection(layout: BotLayout, from: string, to: string): BotLayout | null {
  if (layout.sections.some((section) => section.name !== from && sameName(section.name, to))) {
    return null;
  }
  return {
    ...layout,
    renames: [...(layout.renames ?? []), { from, to }],
    sections: layout.sections.map((section) =>
      section.name === from ? { name: to, botIds: section.botIds } : section,
    ),
  };
}

export function deleteSection(layout: BotLayout, name: string): BotLayout {
  const removed = layout.sections.find((section) => section.name === name);
  return {
    pinned: layout.pinned,
    ungrouped: [...layout.ungrouped, ...(removed?.botIds ?? [])],
    sections: layout.sections.filter((section) => section.name !== name),
  };
}

export function stepSection(layout: BotLayout, name: string, delta: -1 | 1): BotLayout | null {
  const from = layout.sections.findIndex((section) => section.name === name);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= layout.sections.length) {
    return null;
  }
  const sections = [...layout.sections];
  const [moved] = sections.splice(from, 1);
  if (moved === undefined) {
    return null;
  }
  sections.splice(to, 0, moved);
  return { ...layout, sections };
}

export function applyLayout(bots: readonly Bot[], layout: BotLayout): Bot[] {
  const place = new Map<string, Pick<Bot, 'pinned' | 'group' | 'position'>>();
  let position = 0;
  const put = (id: string, pinned: boolean, group: string | null) => {
    place.set(id, { pinned, group, position });
    position += 1;
  };
  for (const id of layout.pinned) {
    const stored = bots.find((entry) => entry.id === id)?.group ?? null;
    const group =
      stored === null
        ? null
        : (layout.renames?.find((rename) => sameName(rename.from, stored))?.to ?? stored);
    const kept = layout.sections.find((section) => group !== null && sameName(section.name, group));
    put(id, true, kept?.name ?? null);
  }
  for (const id of layout.ungrouped) {
    put(id, false, null);
  }
  for (const section of layout.sections) {
    for (const id of section.botIds) {
      put(id, false, section.name);
    }
  }
  return bots.map((bot) => ({ ...bot, ...place.get(bot.id) }));
}

function sameName(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}
