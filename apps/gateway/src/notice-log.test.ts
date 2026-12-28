import { describe, expect, it } from 'vitest';
import { createNoticeLog, noticeRepeatMs } from './notice-log.js';

const at = (ms: number): Date => new Date(Date.parse('2026-11-22T22:00:00.000Z') + ms);

describe('notice log', () => {
  it('lets a golem notify once for a reason, then holds the same reason back for a while', () => {
    const log = createNoticeLog();
    const reason = 'The version workflow failed on master today';
    expect(log.allow('bot-a', reason, at(0))).toBe(true);
    expect(
      log.allow('bot-a', 'the version workflow has failed on master today', at(30 * 60_000)),
    ).toBe(false);
    expect(log.allow('bot-a', reason, at(noticeRepeatMs))).toBe(true);
  });

  it.each([
    ["Reply to Alice's mail about the contract", "Reply to Bob's mail about the contract"],
    ['Approve the merge of pull request 205 now', 'Approve the merge of pull request 206 now'],
    ['The version workflow failed on master', 'The deploy workflow failed on master'],
    [
      'Approve the wire transfer to the bank today',
      'Approve the wire transfer to the landlord today',
    ],
  ])('lets a different notice through at once: %s', (first, second) => {
    const log = createNoticeLog();
    expect(log.allow('bot-a', first, at(0))).toBe(true);
    expect(log.allow('bot-a', second, at(60_000))).toBe(true);
  });

  it('remembers every recent reason, so two alerts taking turns each go out once', () => {
    const log = createNoticeLog();
    const a = 'The version workflow failed on master today';
    const b = 'A mail from the bank needs your reply today';
    expect(
      [0, 1, 2, 3].map((n) => log.allow('bot-a', n % 2 === 0 ? a : b, at(n * 60_000))),
    ).toEqual([true, true, false, false]);
  });

  it('keeps each golem apart', () => {
    const log = createNoticeLog();
    const reason = 'A mail from the bank needs your reply today';
    expect(log.allow('bot-a', reason, at(0))).toBe(true);
    expect(log.allow('bot-b', reason, at(0))).toBe(true);
  });
});
