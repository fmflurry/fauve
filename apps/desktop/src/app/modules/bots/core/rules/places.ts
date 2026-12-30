import { translate } from '@/core/i18n';
import { Injectable, signal } from '@angular/core';
import {
  placeKinds,
  viewedBoard,
  type Board,
  type BoardSummary,
  type Channel,
  type ChannelSummary,
  type Place,
  type PlaceKind,
} from '@fauve/shared';
import type { ChannelWork } from './channel-view';

/** Keep unscoped history at home. A session may contain work for several boards. */
export function forBoard<T extends { readonly boardId?: string }>(
  rows: readonly T[],
  boardId: string | undefined,
): readonly T[] {
  return boardId ? rows.filter((row) => row.boardId === boardId) : rows;
}

/** Something to ask the golem, ready to be finished in the composer. */
export type Idea = { readonly label: string; readonly text: string };

export const homeIdeas: readonly Idea[] = [
  {
    get label() {
      return translate('Look into something');
    },
    get text() {
      return translate('Look into ');
    },
  },
  {
    get label() {
      return translate('Fix a bug');
    },
    get text() {
      return translate('Find and fix this bug: ');
    },
  },
  {
    get label() {
      return translate('Plan a feature');
    },
    get text() {
      return translate('Write the plan for ');
    },
  },
  {
    get label() {
      return translate('Remind me');
    },
    get text() {
      return translate('Remind me to ');
    },
  },
  {
    get label() {
      return translate('Keep watch');
    },
    get text() {
      return translate('Every morning, check ');
    },
  },
];

export const workIdeas: readonly Idea[] = [
  {
    get label() {
      return translate('Sum it up');
    },
    get text() {
      return translate('Sum up everything you have in hand, in a few lines.');
    },
  },
  {
    get label() {
      return translate('What is stuck?');
    },
    get text() {
      return translate('Is anything you have in hand stuck? Tell me what you need.');
    },
  },
];

/** What the golem says of the place it presents, and what it can do there. */
export type PlaceTalk = {
  readonly channelWork?: ChannelWork | null;
  readonly line: string;
  readonly ideas: readonly Idea[];
};

/**
 * The companion's side of a page that opens next to it. A page that finds one is on stage: the
 * golem shows the way around, so the page brings no side panel of its own.
 */
@Injectable()
export class PlaceStage {
  readonly talk = signal<PlaceTalk | null>(null);
}

export const placeNames: Readonly<Record<PlaceKind, string>> = {
  get boards() {
    return translate('Boards');
  },
  get threads() {
    return translate('Threads');
  },
  get channels() {
    return translate('Channels');
  },
  get sketches() {
    return translate('Sketches');
  },
  plugins: 'Plugins',
};

/** The private conversation can cover a thread, but never belongs to its transcript. */
export function hasOwnConversation(place: Place | null): boolean {
  return (place?.kind === 'threads' || place?.kind === 'channels') && place.id !== null;
}

/** Only boards have a durable association on server messages, jobs and turns. */
export function forPlace<
  T extends { readonly boardId?: string; readonly sessionId?: string | null },
>(rows: readonly T[], place: Place | null, session: string | null = null): readonly T[] {
  const boardId = viewedBoard(place);
  if (place && !boardId) return [];
  const visible = forBoard(rows, boardId);
  return session ? visible.filter((row) => row.sessionId === session) : visible;
}

/** Requests sent through the companion composer carry the place open at send time. */
export function belongsHere(viewing: Place | undefined, place: Place | null): boolean {
  return !place || (!hasOwnConversation(place) && samePlace(viewing ?? null, place));
}

export function samePlace(a: Place | null, b: Place | null): boolean {
  return a?.kind === b?.kind && a?.id === b?.id;
}

export function placeAt(url: string): Place | null {
  const [path = '', query = ''] = url.split('#', 1)[0]?.split('?') ?? [];
  const [first, second] = path.split('/').filter((part) => part !== '');
  const kind = placeKinds.find((entry) => entry === first);
  if (kind === undefined) return null;
  const id = kind === 'plugins' ? new URLSearchParams(query).get('plugin') : decoded(second);
  return { kind, id: id === null || id === '' ? null : id };
}

export function placeLink({ kind, id }: Place): string {
  if (id === null) return `/${kind}`;
  const entry = encodeURIComponent(id);
  return kind === 'plugins' ? `/plugins?plugin=${entry}` : `/${kind}/${entry}`;
}

function decoded(part: string | undefined): string | null {
  if (part === undefined) return null;
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

export function boardsTalk(boards: readonly BoardSummary[]): PlaceTalk {
  if (boards.length === 0) {
    return {
      line: translate('No board yet. Tell me about a project, and I lay it out in cards.'),
      ideas: [
        { label: translate('Plan a project'), text: translate('Make a board for this project: ') },
      ],
    };
  }
  const running = sum(boards, 'running');
  const review = sum(boards, 'review');
  const failed = sum(boards, 'failed');
  const state = [
    running > 0 ? translate('{0} at work', cards(running)) : '',
    review > 0 ? translate('{0} for you to review', cards(review)) : '',
    failed > 0 ? translate('{0} stuck', cards(failed)) : '',
  ].filter((part) => part !== '');
  return {
    line:
      state.length === 0
        ? translate('{0}, and nothing waits for you.', count(boards.length, 'project'))
        : `${sentence(state)}.`,
    ideas: [
      { label: translate('Plan a project'), text: translate('Make a board for this project: ') },
      {
        label: translate('Where do things stand?'),
        text: translate('Where do my projects stand?'),
      },
    ],
  };
}

export function boardTalk(board: Board): PlaceTalk {
  const at = (column: string): number =>
    board.cards.filter((card) => card.column === column).length;
  const done = at('done');
  const next =
    at('review') > 0
      ? translate('{0} for you to review', cards(at('review')))
      : at('failed') > 0
        ? translate('{0} stuck', cards(at('failed')))
        : at('running') > 0
          ? translate('{0} at work', cards(at('running')))
          : at('todo') > 0
            ? translate('{0} to start', cards(at('todo')))
            : at('blocked') > 0
              ? translate('{0} blocked', cards(at('blocked')))
              : '';
  return {
    line:
      board.cards.length === 0
        ? translate('Nothing here yet. Tell me what has to happen, and I write the cards.')
        : translate('{0} of {1} done', done, board.cards.length) +
          (next === '' ? '.' : `, ${next}.`),
    ideas: [
      { label: translate('Add cards'), text: translate('Add cards to this board for ') },
      ...(at('todo') > 0
        ? [
            {
              label: translate('Start what is ready'),
              text: translate('Start the cards that are ready on this board'),
            },
          ]
        : []),
      {
        label: translate('What is blocked?'),
        text: translate('What is blocked on this board, and why?'),
      },
    ],
  };
}

export function channelsTalk(channels: readonly ChannelSummary[]): PlaceTalk {
  const ideas = [
    {
      label: translate('Gather agents'),
      text: translate('Open a channel with the right agents for '),
    },
  ];
  const open = channels.filter((channel) => channel.state !== 'archived');
  if (open.length === 0) {
    return {
      line: translate('I can put several agents around one question. Give me the question.'),
      ideas,
    };
  }
  const busy = open.filter((channel) => channel.running);
  return {
    line:
      busy.length === 0
        ? translate('{0}, all quiet.', count(open.length, 'channel'))
        : busy.length === 1
          ? translate('They are at work in {0}.', busy[0]?.title ?? translate('one channel'))
          : translate('They are at work in {0} channels.', busy.length),
    ideas,
  };
}

export function channelTalk(channel: Channel, nameOf: (id: string) => string | null): PlaceTalk {
  if (channel.messageThread) return { line: channel.title, ideas: [] };
  const lead = channel.bearerId === null ? null : nameOf(channel.bearerId);
  const others = channel.participants
    .filter((id) => id !== channel.bearerId)
    .flatMap((id) => nameOf(id) ?? []);
  const who =
    lead === null
      ? translate('Nobody leads this channel.')
      : translate(
          '{0} leads this one{1}.',
          lead,
          others.length === 0 ? '' : translate(' with {0}', sentence(others)),
        );
  return {
    line: channel.running ? translate('{0} They are at work.', who) : who,
    ideas: [
      {
        label: translate('Sum it up'),
        text: translate('Sum up this channel: what is decided, what is open?'),
      },
      { label: translate('Pass a word on'), text: translate('Tell this channel that ') },
      ...(channel.running
        ? [{ label: translate('Stop it'), text: translate('Stop the work in this channel') }]
        : []),
    ],
  };
}

export function sketchesTalk(shown: number): PlaceTalk {
  return {
    line:
      shown === 0
        ? translate('Draw it by hand, and I turn it into cards or a clean diagram.')
        : translate('{0}. I can turn one into cards or a clean diagram.', count(shown, 'sketch')),
    ideas: [
      {
        label: translate('Turn one into cards'),
        text: translate('Turn this sketch into cards: @sketch/'),
      },
    ],
  };
}

export function pluginsTalk(active: number): PlaceTalk {
  return {
    line:
      active === 0
        ? translate('No plugin yet. Tell me what you keep track of, and I have one made.')
        : translate('{0}. I read and fill them for you.', count(active, 'plugin')),
    ideas: [
      { label: translate('Make a plugin'), text: translate('Make me a plugin to keep track of ') },
    ],
  };
}

/** `entries` is null for a plugin that keeps none, such as a calendar. */
export function pluginTalk(name: string, entries: number | null): PlaceTalk {
  return {
    line:
      entries === null
        ? translate('Here is {0}.', name)
        : entries === 0
          ? translate('Nothing in {0} yet. Tell me what to put in it.', name)
          : translate('{0} in {1}.', count(entries, 'entry'), name),
    ideas: [
      { label: translate('Add to it'), text: translate('Add to {0}: ', name) },
      { label: translate('Ask about it'), text: translate('In {0}, ', name) },
    ],
  };
}

type Progress = {
  /** The cards by where they stand, for a bar. Empty when the board has none. */
  readonly parts: readonly {
    readonly kind: 'done' | 'running' | 'review' | 'failed' | 'ahead';
    readonly cards: number;
  }[];
  readonly line: string;
};

export function boardProgress({ counts, blockedCount }: BoardSummary): Progress {
  const ahead = counts.backlog + blockedCount + counts.todo;
  const total = ahead + counts.running + counts.review + counts.done + counts.failed;
  if (total === 0) return { parts: [], line: translate('No card yet') };
  const parts = [
    { kind: 'done' as const, cards: counts.done },
    { kind: 'running' as const, cards: counts.running },
    { kind: 'review' as const, cards: counts.review },
    { kind: 'failed' as const, cards: counts.failed },
    { kind: 'ahead' as const, cards: ahead },
  ].filter((part) => part.cards > 0);
  const line = [
    translate('{0} of {1} done', counts.done, total),
    counts.running > 0 ? translate('{0} at work', counts.running) : '',
    counts.review > 0 ? translate('{0} to review', counts.review) : '',
    counts.failed > 0 ? translate('{0} stuck', counts.failed) : '',
    blockedCount > 0 ? translate('{0} blocked', blockedCount) : '',
  ];
  return { parts, line: line.filter((part) => part !== '').join(' · ') };
}

function sum(boards: readonly BoardSummary[], column: keyof BoardSummary['counts']): number {
  return boards.reduce((total, board) => total + board.counts[column], 0);
}

function count(
  amount: number,
  kind: 'entry' | 'sketch' | 'project' | 'channel' | 'plugin',
): string {
  switch (kind) {
    case 'entry':
      return amount === 1 ? translate('One entry') : translate('{0} entries', amount);
    case 'sketch':
      return amount === 1 ? translate('One sketch') : translate('{0} sketches', amount);
    case 'project':
      return amount === 1 ? translate('One project') : translate('{0} projects', amount);
    case 'channel':
      return amount === 1 ? translate('One channel') : translate('{0} channels', amount);
    case 'plugin':
      return amount === 1 ? translate('One plugin') : translate('{0} plugins', amount);
  }
}

function cards(amount: number): string {
  return amount === 1 ? translate('one card') : translate('{0} cards', amount);
}

function sentence(parts: readonly string[]): string {
  const line =
    parts.length < 2
      ? (parts[0] ?? '')
      : translate('{0} and {1}', parts.slice(0, -1).join(', '), parts.at(-1));
  return line.charAt(0).toUpperCase() + line.slice(1);
}
