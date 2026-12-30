import { translate } from '@/core/i18n';
import {
  mascotAppearance,
  stripHiddenText,
  type Approval,
  type Bot,
  type BotTurn,
} from '@fauve/shared';
import { namedPeer } from './chat-handoff';
import { nameKey } from './name-key';
import { workingStatusText } from './working-status';

export const golemMoods = [
  'idle',
  'listening',
  'hearing',
  'dialing',
  'muted',
  'thinking',
  'working',
  'speaking',
  'asking',
  'presenting',
  'happy',
  'asleep',
] as const;

export type GolemMood = (typeof golemMoods)[number];

/** Something the companion has in hand, whoever does it. */
export type Job = {
  readonly id: string;
  readonly botId: string;
  readonly golem: string;
  /** Null when the server cannot say which work this is, so it cannot be stopped either. */
  readonly turnId: string | null;
  /** The session of its golem it runs in, or null in the chat itself. */
  readonly sessionId: string | null;
  readonly boardId?: string;
  readonly label: string;
  readonly askedBy?: string;
  readonly status: string | null;
  /** The words it writes now. */
  readonly writing: string | null;
  readonly startedAt: string | null;
  readonly color: string;
  readonly waiting: boolean;
};

export function jobsInHand(
  companionId: string,
  bots: readonly Bot[],
  busy: ReadonlySet<string>,
  turns: ReadonlyMap<string, readonly BotTurn[]>,
  approvals: readonly Approval[],
): Job[] {
  const waiting = new Set(approvals.map((approval) => approval.botId));
  const jobs = bots.flatMap((bot): Job[] => {
    const own = bot.id === companionId;
    const running = (turns.get(bot.id) ?? []).filter(
      (turn) => !own || turn.sessionId !== undefined,
    );
    const about = {
      botId: bot.id,
      golem: bot.name,
      color: mascotAppearance(bot.id, bot.appearance).eyes,
      // An approval names its golem, not the turn: with two at once, nobody knows which one waits.
      waiting: waiting.has(bot.id) && running.length < 2,
    };
    if (running.length === 0) {
      return own || !(busy.has(bot.id) || about.waiting)
        ? []
        : [
            {
              ...about,
              id: bot.id,
              turnId: null,
              sessionId: null,
              label: about.waiting ? translate('Waiting for your OK') : translate('Working'),
              status: null,
              writing: null,
              startedAt: null,
            },
          ];
    }
    return running.map((turn) => ({
      ...about,
      id: turn.id,
      turnId: turn.id,
      sessionId: turn.sessionId ?? null,
      ...(turn.boardId ? { boardId: turn.boardId } : {}),
      ...jobTitle(turn, bot, bots),
      status:
        turn.status === undefined
          ? null
          : stripHiddenText(workingStatusText(turn.status, turn.label)),
      writing: turn.preview == null ? null : stripHiddenText(turn.preview),
      startedAt: turn.startedAt,
    }));
  });
  return jobs.sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
}

function jobTitle(turn: BotTurn, bot: Bot, bots: readonly Bot[]): Pick<Job, 'label' | 'askedBy'> {
  const line = stripHiddenText(turn.label).replace(/\s+/g, ' ').trim();
  const sender = turn.kind === 'ask' ? namedPeer(line, bot.id, bots)?.peer : undefined;
  if (sender) {
    const askedBy = stripHiddenText(sender.name).replace(/\s+/g, ' ').trim();
    const to = stripHiddenText(bot.name).replace(/\s+/g, ' ').trim();
    if (nameKey(askedBy) === nameKey(to)) return { label: translate('Delegated to {0}', to) };
    return { label: `${askedBy} → ${to}`, askedBy };
  }
  return {
    label: line.length === 0 ? translate('Working') : line.charAt(0).toUpperCase() + line.slice(1),
  };
}

/** Hearing is the owner who talks now; listening is the line that waits for them. */
export type CallMood = 'dialing' | 'listening' | 'hearing' | 'thinking' | 'speaking' | 'muted';

export type CompanionState = {
  readonly offline: boolean;
  /** What the voice call does now, or null without one. */
  readonly call: CallMood | null;
  readonly dictating: boolean;
  readonly typing: boolean;
  readonly asking: boolean;
  /** Null when the companion itself does nothing. */
  readonly doing: 'thinking' | 'working' | 'speaking' | null;
  /** Something just opened beside the golem. */
  readonly presenting: boolean;
  readonly finished: boolean;
  readonly drowsy: boolean;
};

export function companionMood(state: CompanionState): GolemMood {
  if (state.offline) return 'asleep';
  if (state.call !== null) return state.call;
  if (state.dictating) return 'listening';
  if (state.asking) return 'asking';
  if (state.presenting) return 'presenting';
  if (state.doing !== null) return state.doing;
  if (state.finished) return 'happy';
  if (state.typing) return 'listening';
  return state.drowsy ? 'asleep' : 'idle';
}

export function greeting(hour: number, name: string | null): string {
  const hello =
    hour < 5
      ? translate('Still up')
      : hour < 12
        ? translate('Good morning')
        : hour < 18
          ? translate('Good afternoon')
          : translate('Good evening');
  const who = name?.trim() ?? '';
  const end = hour < 5 ? '?' : '.';
  return who === '' ? `${hello}${end}` : `${hello}, ${who}${end}`;
}

/** What the companion says of the day, in one line. */
export function dayLine(state: {
  readonly offline: boolean;
  readonly approvals: number;
  readonly jobs: number;
  readonly results?: number;
}): string {
  if (state.offline) return translate('I lost the server. I will wake up as soon as it is back.');
  if (state.approvals > 0) {
    return state.approvals === 1
      ? translate('One thing needs your OK.')
      : translate('{0} things need your OK.', state.approvals);
  }
  if (state.jobs > 0) {
    return state.jobs === 1
      ? translate('I have one thing in hand. Go on with your day.')
      : translate('I have {0} things in hand. Go on with your day.', state.jobs);
  }
  if (state.results) {
    return state.results === 1
      ? translate('I have an update from your routine.')
      : translate('I have {0} updates from your routines.', state.results);
  }
  return translate('What can I take off your hands?');
}

/** Light enough for dark words on it, and for words of it on the dark themes. */
export function readableGlow(color: string): string {
  const channels = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255);
  if (channels.length !== 3 || channels.some(Number.isNaN)) return color;
  const linear = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  const [red = 0, green = 0, blue = 0] = linear;
  const light = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  if (light >= glowLight) return color;
  const white = Math.round(((glowLight - light) / (1 - light)) ** 0.5 * 100);
  return `color-mix(in srgb, #fff ${white}%, ${color})`;
}

const glowLight = 0.32;
