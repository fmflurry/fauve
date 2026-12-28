import { describe, expect, it } from 'vitest';
import {
  consumeTabStream,
  parseTabAnswer,
  parseTabCommand,
  parseTabPresence,
  presenceUrl,
  tabCommandSummary,
  tabLimits,
} from './browser-tabs.js';

const id = '00000000-0000-4000-8000-000000000001';

describe('tab commands', () => {
  it('takes every command kind', () => {
    const commands = [
      { kind: 'open', url: 'https://example.com' },
      { kind: 'navigate', tabId: '4', url: 'http://localhost:3000/a' },
      { kind: 'back' },
      { kind: 'forward', tabId: '4' },
      { kind: 'reload' },
      { kind: 'snapshot' },
      { kind: 'screenshot' },
      { kind: 'click', target: { ref: 'e12' } },
      { kind: 'click', target: { x: 10, y: 20 } },
      { kind: 'type', target: { css: 'input[name=q]' }, text: 'golems', submit: true },
      { kind: 'press', key: 'Control+Shift+K' },
      { kind: 'press', key: 'Enter' },
      { kind: 'scroll', dy: -400 },
      { kind: 'wait_for', text: 'Done' },
      { kind: 'wait_for', ms: 500 },
      { kind: 'close_tab', tabId: '9' },
    ];
    for (const command of commands) {
      expect(parseTabCommand(command).success, JSON.stringify(command)).toBe(true);
    }
    expect(parseTabCommand({ kind: 'type', target: { ref: 'e1' }, text: 'a' }).data).toMatchObject({
      submit: false,
    });
  });

  it('refuses what a card could not show or a tab must not open', () => {
    const refused = [
      { kind: 'open', url: 'javascript:alert(1)' },
      { kind: 'open', url: 'file:///etc/passwd' },
      { kind: 'navigate', url: 'chrome://settings' },
      { kind: 'type', target: { ref: 'e1' }, text: 'a‮b' },
      { kind: 'type', target: { ref: 'e1' }, text: 'x'.repeat(tabLimits.typeText + 1) },
      { kind: 'click', target: { ref: 'e1', css: 'a' } },
      { kind: 'click', target: { ref: 'button' } },
      { kind: 'press', key: 'Hyper+K' },
      { kind: 'wait_for', text: 'a', ms: 2 },
      { kind: 'wait_for' },
      { kind: 'wait_for', ms: tabLimits.waitMs + 1 },
      { kind: 'snapshot', tabId: 'abc' },
      { kind: 'snapshot', extra: true },
      { kind: 'drag' },
    ];
    for (const command of refused) {
      expect(parseTabCommand(command).success, JSON.stringify(command)).toBe(false);
    }
  });

  it('says what each command does, typed text whole', () => {
    expect(
      tabCommandSummary({
        kind: 'type',
        target: { ref: 'e3' },
        text: 'line\none',
        submit: true,
      }),
    ).toBe('Type "line\\none" into [e3], then press Enter');
    expect(tabCommandSummary({ kind: 'scroll', dx: 0, dy: -300 })).toBe('Scroll up 300 px');
    expect(tabCommandSummary({ kind: 'wait_for', ms: 250 })).toBe('Wait 250 ms');
    expect(tabCommandSummary({ kind: 'open', url: 'https://a.example/' })).toBe(
      'Open https://a.example/ in a new tab',
    );
  });
});

describe('tab answers and presence', () => {
  it('takes a result or a coded failure', () => {
    expect(
      parseTabAnswer({ ok: true, result: { text: 'Hi', image: 'aGk=', tab: null } }).success,
    ).toBe(true);
    expect(parseTabAnswer({ ok: false, code: 'denied', error: 'No' }).success).toBe(true);
    expect(parseTabAnswer({ ok: false, code: 'nope', error: 'No' }).success).toBe(false);
    expect(
      parseTabAnswer({ ok: true, result: { text: 'Hi', image: 'not base64!', tab: null } }).success,
    ).toBe(false);
  });

  it('takes at most 50 tabs', () => {
    const tab = { id: '1', url: 'https://a.example/', title: 'A', active: false };
    expect(parseTabPresence({ name: 'Chrome', tabs: [tab] }).success).toBe(true);
    expect(parseTabPresence({ name: 'Chrome', tabs: Array(51).fill(tab) }).success).toBe(false);
  });

  it('drops the query, fragment, and credentials of a listed address', () => {
    expect(presenceUrl('https://u:p@a.example/path?token=1#x')).toBe('https://a.example/path');
    expect(presenceUrl('chrome://extensions')).toBe('');
    expect(presenceUrl('nonsense')).toBe('');
  });
});

describe('tab stream', () => {
  it('reads complete command events and keeps the rest', () => {
    const event = {
      type: 'tab.command',
      id,
      botId: 'b',
      botName: 'Scout',
      command: { kind: 'back' },
    };
    const odd = { ...event, id: '00000000-0000-4000-8000-000000000002', command: { kind: 'fly' } };
    const buffer = `: open\n\ndata: ${JSON.stringify(event)}\n\n: ping\n\ndata: ${JSON.stringify(odd)}\n\ndata: {"type"`;
    const read = consumeTabStream(buffer);
    expect(read.events).toEqual([event]);
    expect(read.unknown).toEqual([odd.id]);
    expect(read.rest).toBe('data: {"type"');
    expect(read.golem).toEqual([]);
  });

  it('reads a golem browser command apart from the tab commands (ADR 0242)', () => {
    const golem = {
      type: 'golem.command',
      id,
      botId: 'b',
      botName: 'Scout',
      command: { kind: 'open', url: 'https://example.com/' },
    };
    const read = consumeTabStream(`data: ${JSON.stringify(golem)}\n\n`);
    expect(read.events).toEqual([]);
    expect(read.golem).toEqual([golem]);
    expect(read.unknown).toEqual([]);
  });
});
