import { nearDuplicate } from './near-duplicate.js';

export const noticeRepeatMs = 12 * 60 * 60 * 1000;
const noticeOverlap = 0.85;
const reasonMaxLength = 200;

export type NoticeLog = {
  allow(botId: string, reason: string, now: Date): boolean;
};

function numbers(text: string): string {
  return (text.match(/\d+/g) ?? []).join(' ');
}

function repeats(reason: string, previous: string): boolean {
  return numbers(reason) === numbers(previous) && nearDuplicate(reason, previous, noticeOverlap);
}

export function createNoticeLog(): NoticeLog {
  const recent = new Map<string, { readonly reason: string; readonly at: number }[]>();
  return {
    allow(botId, given, now) {
      const reason = given.slice(0, reasonMaxLength);
      const since = now.getTime() - noticeRepeatMs;
      const kept = (recent.get(botId) ?? []).filter((entry) => entry.at > since);
      if (kept.some((entry) => repeats(reason, entry.reason))) {
        recent.set(botId, kept);
        return false;
      }
      recent.set(botId, [...kept, { reason, at: now.getTime() }]);
      return true;
    },
  };
}

export const gatewayNoticeLog = createNoticeLog();
