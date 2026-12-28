import { parsePlace, type OwnerFile, type Place } from '@fauve/shared';
import { outboxKey } from '@/core/rules/outbox-key.rule';

export type OutboxEntry = {
  readonly voiceCallId?: string;
  readonly followUpCallId?: string;
  readonly id: string;
  readonly botId: string;
  readonly content: string;
  readonly replyToId?: string;
  readonly screenshotPng?: string;
  readonly attachments?: readonly OwnerFile[];
  readonly image?: true;
  readonly file?: string;
  readonly createdAt: string;
  readonly stored?: true;
  readonly sessionId?: string;
  /** What was open beside the companion when its owner wrote. */
  readonly viewing?: Place;
};

const sessionTargetMaxLength = 36;
const fileNameMaxLength = 255;

export const payloadLimit = 10;

export type OutboxPayload = Pick<OutboxEntry, 'screenshotPng' | 'attachments'>;

export function carriesPayload(entry: OutboxEntry): boolean {
  return entry.image === true || entry.file !== undefined;
}

export function splitPayload(entry: OutboxEntry): {
  readonly entry: OutboxEntry;
  readonly payload: OutboxPayload | null;
} {
  const { screenshotPng, attachments, ...rest } = entry;
  const files = attachments !== undefined && attachments.length > 0 ? attachments : undefined;
  if (screenshotPng === undefined && files === undefined) {
    return { entry: rest, payload: null };
  }
  return {
    entry: {
      ...rest,
      ...(screenshotPng === undefined ? {} : { image: true as const }),
      ...(files === undefined ? {} : { file: fileMark(files) }),
    },
    payload: {
      ...(screenshotPng === undefined ? {} : { screenshotPng }),
      ...(files === undefined ? {} : { attachments: files }),
    },
  };
}

export function fileMark(files: readonly OwnerFile[]): string {
  const names = files.map((file) => file.name).join(', ');
  return names.length <= fileNameMaxLength ? names : `${names.slice(0, fileNameMaxLength - 1)}…`;
}

export const outboxLimit = 50;
export const outboxCap = outboxLimit * 2;
const rawLimit = 1_000_000;

export function needsConfirm(entry: OutboxEntry): boolean {
  return /^\s*(in local\b|\/do\b)/i.test(entry.content);
}

export function parseOutbox(raw: string | null): OutboxEntry[] {
  if (raw === null || raw.length > rawLimit) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed
    .flatMap((item: unknown): OutboxEntry[] => {
      if (typeof item !== 'object' || item === null) {
        return [];
      }
      const {
        id,
        botId,
        content,
        replyToId,
        createdAt,
        stored,
        sessionId,
        image,
        file,
        voiceCallId,
        followUpCallId,
        viewing,
      } = item as Record<string, unknown>;
      if (
        typeof id !== 'string' ||
        typeof botId !== 'string' ||
        typeof content !== 'string' ||
        typeof createdAt !== 'string'
      ) {
        return [];
      }
      const place = parsePlace(viewing);
      return [
        {
          id,
          botId,
          content,
          createdAt,
          ...(typeof followUpCallId === 'string' && followUpCallId.length === 36
            ? { followUpCallId }
            : {}),
          ...(typeof voiceCallId === 'string' && voiceCallId.length === 36 ? { voiceCallId } : {}),
          ...(typeof replyToId === 'string' ? { replyToId } : {}),
          ...(stored === true ? { stored } : {}),
          ...(typeof sessionId === 'string' && sessionId.length <= sessionTargetMaxLength
            ? { sessionId }
            : {}),
          ...(place === null ? {} : { viewing: place }),
          ...(image === true ? { image } : {}),
          ...(typeof file === 'string' && file.length > 0 && file.length <= fileNameMaxLength
            ? { file }
            : {}),
        },
      ];
    })
    .slice(0, outboxCap);
}

export function loadOutbox(connectionId: string | null): OutboxEntry[] {
  try {
    return parseOutbox(localStorage.getItem(outboxKey(connectionId)));
  } catch {
    return [];
  }
}

export function saveOutbox(connectionId: string | null, entries: readonly OutboxEntry[]): boolean {
  try {
    const key = outboxKey(connectionId);
    if (entries.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(entries.map((entry) => splitPayload(entry).entry)));
    }
    return true;
  } catch {
    return false;
  }
}
