import type { ClientTab, TabAnswer, TabCommandEvent } from '@fauve/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TabActivityLog } from '../sidepanel/TabActivityLog';
import {
  activityAction,
  activityLimit,
  allowAllRun,
  finishActivity,
  noteRead,
  startActivity,
  type TabActivity,
} from './tab-activity';

const tabs: ClientTab[] = [
  { id: '3', url: 'https://shop.example/cart?token=abc', title: 'Shop', active: true },
];

function event(id: number, command: TabCommandEvent['command']): TabCommandEvent {
  return {
    type: 'tab.command',
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    botId: 'bot-1',
    botName: 'Scout',
    command,
  };
}

const ok = (text: string, url = 'https://shop.example/cart'): TabAnswer => ({
  ok: true,
  result: { text, image: null, tab: { id: '3', url, title: 'Shop', active: true } },
});

describe('activity log entries', () => {
  it('names each action without its page text or full address', () => {
    expect(activityAction({ kind: 'snapshot' }, null)).toBe('Read the page');
    expect(activityAction({ kind: 'navigate', url: 'https://a.example/x?code=1' }, null)).toBe(
      'Go to https://a.example',
    );
    expect(activityAction({ kind: 'open', url: 'https://b.example/y#z' }, null)).toBe(
      'Open https://b.example in a new tab',
    );
    expect(activityAction({ kind: 'click', target: { ref: 'e4' } }, null)).toBe('Click [e4]');
    expect(activityAction({ kind: 'press', key: 'Enter' }, null)).toBe('Press Enter');
    expect(activityAction({ kind: 'scroll', dx: 0, dy: -300 }, null)).toBe('Scroll up 300 px');
    expect(activityAction({ kind: 'wait_for', ms: 500 }, null)).toBe('Wait 500 ms');
  });

  it('shows typed text only when the field is known not to be a password or payment field', () => {
    const type = {
      kind: 'type',
      target: { ref: 'e2' },
      text: 'hunter2',
      submit: true,
    } as const;
    expect(activityAction(type, false)).toBe('Type "hunter2" into [e2] and press Enter');
    for (const secret of [true, null]) {
      const shown = activityAction(type, secret);
      expect(shown).not.toContain('hunter2');
      expect(shown).toBe('Type ••••••• (7 hidden characters) into [e2] and press Enter');
    }
    expect(activityAction({ ...type, text: '', submit: false }, true)).toBe(
      'Type nothing (clear) into [e2]',
    );
  });

  it('logs newest first, keeps the last 50, and records the outcome without the result', () => {
    let log: TabActivity[] = [];
    for (let index = 1; index <= activityLimit + 5; index += 1) {
      const one = event(index, { kind: 'snapshot', tabId: '3' });
      log = startActivity(log, one, allowAllRun(one.command, tabs, new Map()), index * 1000);
    }
    expect(log).toHaveLength(activityLimit);
    expect(log[0]).toMatchObject({
      id: event(55, { kind: 'snapshot' }).id,
      at: 55_000,
      botName: 'Scout',
      action: 'Read the page',
      origin: 'https://shop.example',
      outcome: 'running',
    });
    const id = log[0]?.id ?? '';
    const done = finishActivity(
      log,
      id,
      { kind: 'snapshot', tabId: '3' },
      ok('Secret page words'),
      null,
    );
    expect(done[0]).toMatchObject({ outcome: 'ok', error: null });
    expect(JSON.stringify(done)).not.toContain('Secret page words');
    const failed = finishActivity(
      log,
      id,
      { kind: 'snapshot', tabId: '3' },
      {
        ok: false,
        code: 'denied',
        error: 'The tab moved to another site.',
      },
      null,
    );
    expect(failed[0]).toMatchObject({
      outcome: 'error',
      error: 'denied: The tab moved to another site.',
    });
    const again = event(55, { kind: 'snapshot', tabId: '3' });
    expect(startActivity(log, again, allowAllRun(again.command, tabs, new Map()), 0)).toHaveLength(
      activityLimit,
    );
  });

  it('renders the time, action, origin, and outcome, and nothing with no action', () => {
    const one = event(1, {
      kind: 'type',
      target: { ref: 'e2' },
      text: 'hunter2',
      submit: false,
      tabId: '3',
    });
    const run = allowAllRun(one.command, tabs, new Map());
    let log = startActivity([], one, run, Date.UTC(2026, 10, 30, 14, 5, 9));
    log = finishActivity(log, one.id, run.command, ok('Typed 7 characters.'), true);
    const html = renderToStaticMarkup(
      createElement(TabActivityLog, { activity: log, timeZone: 'UTC' }),
    );
    expect(html).toContain('Browser activity');
    expect(html).toContain('14:05:09');
    expect(html).toContain('Scout: Type ••••••• (7 hidden characters) into [e2]');
    expect(html).toContain('https://shop.example');
    expect(html).not.toContain('token=abc');
    expect(html).toContain('OK');
    expect(html).not.toContain('hunter2');
    expect(renderToStaticMarkup(createElement(TabActivityLog, { activity: [] }))).toBe('');
  });
});

describe('what runs under allow-all', () => {
  it('freezes the tab and its origin, and refuses a non-web tab by sending no origin', () => {
    expect(allowAllRun({ kind: 'reload' }, tabs, new Map())).toEqual({
      command: { kind: 'reload', tabId: '3' },
      origin: 'https://shop.example',
    });
    expect(allowAllRun({ kind: 'snapshot' }, [], new Map())).toEqual({
      command: { kind: 'snapshot' },
      origin: null,
    });
  });

  it('aims a page action at the origin the golem last read, so a moved tab is refused', () => {
    const snapshot = { command: { kind: 'snapshot', tabId: '3' }, origin: 'https://shop.example' };
    const reads = noteRead(new Map(), snapshot as never, ok('read', 'https://shop.example/a'));
    expect(reads.get('3')).toBe('https://shop.example');
    const now: ClientTab[] = [{ id: '3', url: 'https://bank.example/', title: '', active: true }];
    expect(allowAllRun({ kind: 'click', target: { ref: 'e1' } }, now, reads)).toEqual({
      command: { kind: 'click', target: { ref: 'e1' }, tabId: '3' },
      origin: 'https://shop.example',
    });
    expect(allowAllRun({ kind: 'snapshot' }, now, reads).origin).toBe('https://bank.example');
    expect(allowAllRun({ kind: 'navigate', url: 'https://c.example/' }, now, reads).origin).toBe(
      'https://bank.example',
    );
    const failed = noteRead(reads, snapshot as never, { ok: false, code: 'failed', error: 'x' });
    expect(failed).toBe(reads);
    const closed = noteRead(
      reads,
      { command: { kind: 'close_tab', tabId: '3' }, origin: 'https://shop.example' },
      ok('Closed'),
    );
    expect(closed.has('3')).toBe(false);
  });
});
