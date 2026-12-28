import { translate } from '@/core/i18n';
import {
  channelParticipantsMax,
  channelTitleMaxLength,
  type Channel,
  type ChannelSteering,
  type UpdateChannelRequest,
} from '@fauve/shared';

type Settings = {
  readonly title: string;
  readonly others: readonly string[];
  readonly steering: ChannelSteering;
};

export type ChannelEditDraft = Settings & {
  readonly channelId: string;
  readonly initial: Settings;
};

export type GolemChoice = {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly lock: 'bearer' | 'limit' | null;
};

type Edited = Pick<Channel, 'id' | 'title' | 'bearerId' | 'participants' | 'steering'>;

export function channelEditDraft(channel: Edited): ChannelEditDraft {
  const initial: Settings = {
    title: channel.title,
    steering: channel.steering ?? 'auto',
    others: channel.participants.filter((id) => id !== channel.bearerId),
  };
  return { channelId: channel.id, ...initial, initial };
}

export function draftCount(draft: ChannelEditDraft): number {
  return draft.others.length + 1;
}

export function golemChoice(
  draft: ChannelEditDraft,
  bearerId: string | null,
  golemId: string,
): GolemChoice {
  if (golemId === bearerId) {
    return { checked: true, disabled: true, lock: 'bearer' };
  }
  const checked = draft.others.includes(golemId);
  if (!checked && draftCount(draft) >= channelParticipantsMax) {
    return { checked: false, disabled: true, lock: 'limit' };
  }
  return { checked, disabled: false, lock: null };
}

export function toggleDraftGolem(
  draft: ChannelEditDraft,
  bearerId: string | null,
  golemId: string,
): ChannelEditDraft {
  const choice = golemChoice(draft, bearerId, golemId);
  if (choice.disabled) {
    return draft;
  }
  return {
    ...draft,
    ...(typeof draft.steering === 'object' && draft.steering.steerTo === golemId && choice.checked
      ? { steering: 'auto' as const }
      : {}),
    others: choice.checked
      ? draft.others.filter((id) => id !== golemId)
      : [...draft.others, golemId],
  };
}

export function draftTitleError(draft: ChannelEditDraft): string | null {
  const title = draft.title.trim();
  if (title.length === 0) {
    return translate('Give the channel a name.');
  }
  return title.length > channelTitleMaxLength
    ? translate('A name has at most {0} characters.', channelTitleMaxLength)
    : null;
}

export function channelEditPatch(
  channel: Edited,
  draft: ChannelEditDraft,
): UpdateChannelRequest | null {
  if (draft.channelId !== channel.id || draftTitleError(draft) !== null) {
    return null;
  }
  const title = draft.title.trim();
  const others = draft.others.filter((id) => id !== channel.bearerId);
  // Live refreshes can update another field while this dialog is open.
  const { initial, steering } = draft;
  const sameGolems =
    draft.others.length === initial.others.length &&
    draft.others.every((id) => initial.others.includes(id));
  const sameMode =
    steering === initial.steering ||
    (typeof steering === 'object' &&
      typeof initial.steering === 'object' &&
      steering.steerTo === initial.steering.steerTo);
  const patch: UpdateChannelRequest = {
    ...(sameMode ? {} : { steering }),
    ...(title === initial.title ? {} : { title }),
    ...(sameGolems ? {} : { participants: others }),
  };
  return Object.keys(patch).length === 0 ? null : patch;
}

export function leavingWhileAnswering(channel: Channel, draft: ChannelEditDraft): string[] {
  const kept = new Set([...(channel.bearerId === null ? [] : [channel.bearerId]), ...draft.others]);
  const answering = new Set(
    channel.messages
      .filter((message) => message.status === 'running' && message.botId !== null)
      .map((message) => message.botId),
  );
  return channel.participants.filter((id) => !kept.has(id) && answering.has(id));
}

export function editChoiceIds(golemIds: readonly string[], channel: Edited): string[] {
  const known = new Set(golemIds);
  const ordered = channel.bearerId === null ? [...golemIds] : [channel.bearerId, ...golemIds];
  return [...new Set([...ordered, ...channel.participants.filter((id) => !known.has(id))])];
}
