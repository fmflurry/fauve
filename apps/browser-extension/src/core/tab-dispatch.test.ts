import { tabApprovalMs, type ClientTab, type TabAnswer, type TabCommandEvent } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TabActivity } from './tab-activity';
import { tabChangedError, type TabRun } from './tab-approvals';
import { createTabDispatch } from './tab-dispatch';
import type { TabRunReply } from './tab-messages';

let tabs: ClientTab[] = [];

function event(id: number, command: TabCommandEvent['command']): TabCommandEvent {
  return {
    type: 'tab.command',
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    botId: 'bot-1',
    botName: 'Scout',
    command,
  };
}

const okReply = (url = tabs[0]?.url ?? 'https://shop.example/'): TabRunReply => ({
  answer: {
    ok: true,
    result: { text: 'done', image: null, tab: { id: '3', url, title: '', active: true } },
  },
  secretField: false,
});

function harness(allowAll = true, execute?: (run: TabRun) => Promise<TabRunReply>) {
  const state = { allowAll };
  const ran: TabRun[] = [];
  const answers: { id: string; answer: TabAnswer }[] = [];
  const asked: TabCommandEvent[] = [];
  let log: TabActivity[] = [];
  const dispatch = createTabDispatch({
    allowAll: () => state.allowAll,
    tabs: async () => tabs,
    execute:
      execute ??
      (async (run) => {
        ran.push(run);
        const now = tabs.find((tab) => run.command.kind !== 'open' && tab.id === run.command.tabId);
        if (run.command.kind === 'open') {
          return okReply();
        }
        if (run.origin === null) {
          return {
            answer: { ok: false, code: 'denied', error: 'no web page' },
            secretField: null,
          };
        }
        if (now !== undefined && new URL(now.url).origin !== run.origin) {
          return {
            answer: { ok: false, code: 'denied', error: tabChangedError },
            secretField: null,
          };
        }
        return okReply(now?.url);
      }),
    answer: (id, answer) => answers.push({ id, answer }),
    ask: (one) => asked.push(one),
    log: (update) => {
      log = update(log);
    },
    clock: () => 1_000,
  });
  return { dispatch, state, ran, answers, asked, log: () => log };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('tab commands with Allow all tab actions on', () => {
  it('run at once with no card, answer the gateway, and land in the log', async () => {
    tabs = [{ id: '3', url: 'https://shop.example/', title: 'Shop', active: true }];
    const { dispatch, ran, answers, asked, log } = harness();
    const signal = new AbortController().signal;
    for (const [index, command] of [
      { kind: 'snapshot' },
      { kind: 'screenshot' },
      { kind: 'click', target: { ref: 'e1' } },
      { kind: 'type', target: { ref: 'e2' }, text: 'hi', submit: false },
      { kind: 'navigate', url: 'https://shop.example/b' },
      { kind: 'press', key: 'Enter' },
      { kind: 'scroll', dx: 0, dy: 200 },
      { kind: 'back' },
      { kind: 'forward' },
      { kind: 'reload' },
      { kind: 'wait_for', ms: 10 },
      { kind: 'open', url: 'https://new.example/' },
      { kind: 'close_tab' },
    ].entries()) {
      await dispatch.command(event(index + 1, command as TabCommandEvent['command']), signal);
    }
    expect(asked).toEqual([]);
    expect(ran).toHaveLength(13);
    expect(answers.map((entry) => entry.answer.ok)).toEqual(Array(13).fill(true));
    expect(log()).toHaveLength(13);
    expect(log().every((entry) => entry.outcome === 'ok')).toBe(true);
    expect(log()[0]?.action).toBe('Close the tab');
    expect(log().find((entry) => entry.kind === 'type')?.action).toBe('Type "hi" into [e2]');
  });

  it('never expires a command waiting behind a slow one', async () => {
    vi.useFakeTimers();
    tabs = [{ id: '3', url: 'https://shop.example/', title: 'Shop', active: true }];
    const { dispatch, answers } = harness(true, async () => {
      await new Promise((resolve) => setTimeout(resolve, tabApprovalMs * 2));
      return okReply();
    });
    const signal = new AbortController().signal;
    void dispatch.command(event(1, { kind: 'snapshot' }), signal);
    void dispatch.command(event(2, { kind: 'snapshot' }), signal);
    await vi.advanceTimersByTimeAsync(tabApprovalMs * 4 + 10);
    expect(answers.map((entry) => [entry.id.slice(-1), entry.answer.ok])).toEqual([
      ['1', true],
      ['2', true],
    ]);
  });

  it('runs one command at a time, in order', async () => {
    tabs = [{ id: '3', url: 'https://shop.example/', title: 'Shop', active: true }];
    const order: string[] = [];
    let release: () => void = () => undefined;
    const { dispatch } = harness(true, async (run) => {
      order.push(`start ${run.command.kind}`);
      if (run.command.kind === 'snapshot') {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      order.push(`end ${run.command.kind}`);
      return okReply();
    });
    const signal = new AbortController().signal;
    const first = dispatch.command(event(1, { kind: 'snapshot' }), signal);
    const second = dispatch.command(event(2, { kind: 'reload' }), signal);
    await vi.waitFor(() => expect(order).toEqual(['start snapshot']));
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['start snapshot', 'end snapshot', 'start reload', 'end reload']);
  });

  it('still refuses a page that is not http or https', async () => {
    tabs = [];
    const { dispatch, ran, answers, log } = harness();
    await dispatch.command(event(1, { kind: 'snapshot' }), new AbortController().signal);
    expect(ran[0]?.origin).toBeNull();
    expect(answers[0]?.answer).toMatchObject({ ok: false, code: 'denied' });
    expect(log()[0]).toMatchObject({ outcome: 'error', origin: null });
  });

  it('refuses an action on a tab that moved to another site since the golem read it', async () => {
    tabs = [{ id: '3', url: 'https://shop.example/', title: 'Shop', active: true }];
    const { dispatch, ran, answers, log } = harness();
    const signal = new AbortController().signal;
    await dispatch.command(event(1, { kind: 'snapshot' }), signal);
    tabs = [{ id: '3', url: 'https://bank.example/', title: 'Bank', active: true }];
    await dispatch.command(event(2, { kind: 'click', target: { ref: 'e1' } }), signal);
    expect(ran[1]?.origin).toBe('https://shop.example');
    expect(answers[1]?.answer).toEqual({ ok: false, code: 'denied', error: tabChangedError });
    expect(log()[0]).toMatchObject({ outcome: 'error', origin: 'https://shop.example' });
    await dispatch.command(event(3, { kind: 'snapshot' }), signal);
    await dispatch.command(event(4, { kind: 'click', target: { ref: 'e1' } }), signal);
    expect(answers[3]?.answer.ok).toBe(true);
  });

  it('drops a command whose stream closed before it started', async () => {
    tabs = [{ id: '3', url: 'https://shop.example/', title: 'Shop', active: true }];
    const { dispatch, ran, answers } = harness();
    const controller = new AbortController();
    controller.abort();
    await dispatch.command(event(1, { kind: 'snapshot' }), controller.signal);
    expect(ran).toEqual([]);
    expect(answers).toEqual([]);
  });
});

describe('tab commands with Allow all tab actions off', () => {
  it('become cards and run nothing until the owner allows', async () => {
    tabs = [{ id: '3', url: 'https://shop.example/', title: 'Shop', active: true }];
    const { dispatch, ran, answers, asked, log } = harness(false);
    const one = event(1, { kind: 'snapshot' });
    await dispatch.command(one, new AbortController().signal);
    expect(asked).toEqual([one]);
    expect(ran).toEqual([]);
    expect(answers).toEqual([]);
    expect(log()).toEqual([]);
    const reply = await dispatch.allowed({
      command: { kind: 'snapshot', tabId: '3' },
      origin: 'https://shop.example',
    });
    expect(reply.answer.ok).toBe(true);
    expect(ran).toHaveLength(1);
  });

  it('turns a queued command into a card when the owner switches the setting off', async () => {
    tabs = [{ id: '3', url: 'https://shop.example/', title: 'Shop', active: true }];
    let started = false;
    let release: () => void = () => undefined;
    const { dispatch, state, asked } = harness(true, async () => {
      started = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return okReply();
    });
    const signal = new AbortController().signal;
    const first = dispatch.command(event(1, { kind: 'snapshot' }), signal);
    const second = dispatch.command(event(2, { kind: 'reload' }), signal);
    await vi.waitFor(() => expect(started).toBe(true));
    state.allowAll = false;
    release();
    await Promise.all([first, second]);
    expect(asked.map((one) => one.command.kind)).toEqual(['reload']);
  });
});
