import type { Bot } from '@/modules/bots/core/models/bot.model';
import {
  addSection,
  applyLayout,
  deleteSection,
  dropIndex,
  homeOf,
  layoutOf,
  moveBot,
  renameSection,
  sidebarBots,
  stepBot,
  stepSection,
} from '@/modules/bots/core/rules/sidebar-sections';

const card = {
  pinned: false,
  group: null,
  description: null,
  lastMessage: null,
  unread: false,
  appearance: null,
  agent: null,
  model: null,
  effort: null,
  notificationLevel: 'full' as const,
  notificationGuidance: null,
  providerFallback: null,
  providerFallbacks: null,
  orchestration: null,
  contextCompactAt: null,
  contextAutoCompact: true,
  capabilities: ['bots'] as Bot['capabilities'],
  lastMessageAt: null,
  position: 0,
};

function bot(id: string, name: string, extra: Partial<Bot> = {}): Bot {
  return { id, name, createdAt: '2026-11-04T12:00:00.000Z', ...card, ...extra };
}

const inbox = bot('11111111-2222-4333-8444-555555555555', 'Inbox', { group: 'Family' });
const tinkerer = bot('22222222-3333-4444-8555-666666666666', 'Mac Tinkerer', {
  group: 'Tech',
  position: 1,
});
const chief = bot('33333333-4444-4555-8666-777777777777', 'Chef des Golems', { pinned: true });
const scout = bot('44444444-5555-4666-8777-888888888888', 'Scout', { group: 'Tech' });
const loose = bot('55555555-6666-4777-8888-999999999999', 'Loose');
const bots = [inbox, tinkerer, chief, scout, loose];

describe('sidebar sections', () => {
  it('shows Pinned, the ungrouped bots, then sections in stored order, each by position', () => {
    expect(sidebarBots(bots, ['Tech', 'Empty'], '')).toEqual({
      pinned: [chief],
      ungrouped: [loose],
      sections: [
        { name: 'Tech', bots: [scout, tinkerer] },
        { name: 'Empty', bots: [] },
        { name: 'Family', bots: [inbox] },
      ],
    });
  });

  it('filters by name and hides sections with no match while searching', () => {
    const view = sidebarBots(bots, ['Tech', 'Empty'], 'mac');
    expect(view.pinned).toEqual([]);
    expect(view.sections).toEqual([{ name: 'Tech', bots: [tinkerer] }]);
  });

  it('finds a golem by a later word of its name, in any order', () => {
    expect(sidebarBots(bots, ['Tech'], 'tinker').sections).toEqual([
      { name: 'Tech', bots: [tinkerer] },
    ]);
    expect(sidebarBots(bots, ['Tech'], 'TINKERER mac').sections).toEqual([
      { name: 'Tech', bots: [tinkerer] },
    ]);
  });

  it('moves a bot between lists, onto Pinned, and back out', () => {
    const layout = layoutOf(bots, ['Tech']);
    const pinned = moveBot(layout, scout.id, 'pinned', 0);
    expect(pinned.pinned).toEqual([scout.id, chief.id]);
    expect(pinned.sections[0]?.botIds).toEqual([tinkerer.id]);
    const back = moveBot(pinned, scout.id, 'section:Family', 99);
    expect(back.sections[1]?.botIds).toEqual([inbox.id, scout.id]);
    expect(back.pinned).toEqual([chief.id]);
  });

  it('keeps a drop under the row it was dropped under when the list has changed since', () => {
    const shown = ['dragged', 'a', 'b', 'c'];
    expect(dropIndex(shown, shown, 'dragged', 2)).toBe(2);
    expect(dropIndex(shown, ['dragged', 'b', 'c'], 'dragged', 2)).toBe(1);
    expect(dropIndex(shown, ['new', 'a', 'b', 'c'], 'dragged', 2)).toBe(3);
    expect(dropIndex(shown, ['a', 'c', 'dragged'], 'dragged', 2)).toBe(1);
    expect(dropIndex(shown, ['c'], 'dragged', 2)).toBe(0);
    expect(dropIndex(shown, ['new', 'a'], 'dragged', 0)).toBe(0);
  });

  it('steps a bot up and down inside its list, and stops at the ends', () => {
    const layout = layoutOf(bots, ['Tech']);
    expect(stepBot(layout, tinkerer.id, -1)?.sections[0]?.botIds).toEqual([tinkerer.id, scout.id]);
    expect(stepBot(layout, scout.id, -1)).toBeNull();
    expect(stepBot(layout, tinkerer.id, 1)).toBeNull();
  });

  it('adds, renames, reorders, and deletes sections without losing bots', () => {
    const layout = layoutOf(bots, ['Tech']);
    expect(addSection(layout, 'tech')).toBeNull();
    const added = addSection(layout, 'Later');
    expect(added?.sections.map((section) => section.name)).toEqual(['Tech', 'Family', 'Later']);
    expect(renameSection(layout, 'Tech', 'family')).toBeNull();
    expect(renameSection(layout, 'Tech', 'Gear')?.sections[0]).toEqual({
      name: 'Gear',
      botIds: [scout.id, tinkerer.id],
    });
    expect(stepSection(layout, 'Family', -1)?.sections.map((section) => section.name)).toEqual([
      'Family',
      'Tech',
    ]);
    expect(stepSection(layout, 'Tech', -1)).toBeNull();
    const deleted = deleteSection(layout, 'Tech');
    expect(deleted.ungrouped).toEqual([loose.id, scout.id, tinkerer.id]);
    expect(deleted.sections.map((section) => section.name)).toEqual(['Family']);
  });

  it('applies a layout to the bots the way the gateway stores it', () => {
    const layout = moveBot(layoutOf(bots, ['Tech']), loose.id, 'section:Tech', 0);
    const applied = applyLayout(bots, layout);
    expect(applied.find((entry) => entry.id === loose.id)).toMatchObject({
      pinned: false,
      group: 'Tech',
    });
    const position = (id: string) => applied.find((entry) => entry.id === id)?.position ?? -1;
    expect(position(chief.id)).toBeLessThan(position(loose.id));
    expect(position(loose.id)).toBeLessThan(position(scout.id));
    expect(position(scout.id)).toBeLessThan(position(inbox.id));
  });

  it('treats sections that differ only in case as one, and unpins into either spelling', () => {
    const variants = [
      bot('66666666-7777-4888-8999-aaaaaaaaaaaa', 'Lower', { group: 'work' }),
      bot('77777777-8888-4999-8aaa-bbbbbbbbbbbb', 'Pinned', { group: 'work', pinned: true }),
    ];
    const layout = layoutOf(variants, ['Work']);
    expect(layout.sections).toEqual([{ name: 'Work', botIds: [variants[0]?.id] }]);
    expect(homeOf(layout, variants[1] as Bot)).toBe('section:Work');
  });

  it("keeps a pinned bot's section through a rename", () => {
    const pinnedInTech = { ...scout, pinned: true };
    const layout = renameSection(layoutOf([pinnedInTech, tinkerer], ['Tech']), 'Tech', 'Gear');
    expect(layout?.renames).toEqual([{ from: 'Tech', to: 'Gear' }]);
    expect(applyLayout([pinnedInTech, tinkerer], layout as never)[0]?.group).toBe('Gear');
  });
});
