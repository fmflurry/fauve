import {
  tabApprovalMs,
  tabCommandTimeoutMs,
  tabLimits,
  tabOwnerDeniedError,
  tabPilotId,
  type TabCommandEvent,
} from '@fauve/shared';
import { describe, expect, it, vi } from 'vitest';
import { createTabHub } from './browser-tabs.js';
import { callTabTool, createTabMcp, tabToolNames } from './tab-mcp.js';

const bot = { id: tabPilotId, name: 'Tab Pilot' };
const tab = { id: '7', url: 'https://example.com/', title: 'Example', active: true };

function hubWithBrowser(answerMs = 1_000) {
  let next = 0;
  const hub = createTabHub({ ids: () => `00000000-0000-4000-8000-00000000000${++next}`, answerMs });
  const sent: TabCommandEvent[] = [];
  const leave = hub.connect('device-1', 'Chrome', { send: (event) => sent.push(event) });
  hub.presence('device-1', { name: 'Work Chrome', tabs: [tab] });
  return { hub, sent, leave };
}

describe('tab hub', () => {
  it('lists a connected browser with its tabs and forgets it when the panel closes', () => {
    const { hub, leave } = hubWithBrowser();
    expect(hub.list()).toEqual([{ id: 'device-1', name: 'Work Chrome', tabs: [tab] }]);
    leave();
    expect(hub.list()).toEqual([]);
    expect(hub.presence('device-1', { name: 'x', tabs: [] })).toBe(false);
  });

  it('finds the one browser without a ref, else by name or id', () => {
    const { hub } = hubWithBrowser();
    expect(hub.find(undefined)).toMatchObject({ id: 'device-1' });
    expect(hub.find('work chrome')).toMatchObject({ id: 'device-1' });
    expect(hub.find('device-1')).toMatchObject({ name: 'Work Chrome' });
    expect(hub.find('Firefox')).toBe('No connected browser is named Firefox.');
    hub.connect('device-2', 'Laptop', { send: () => undefined });
    expect(hub.find(undefined)).toMatch(/More than one browser/);
  });

  it('streams a command and resolves with the answer of the device it went to', async () => {
    const { hub, sent } = hubWithBrowser();
    const running = hub.run('device-1', bot, { kind: 'snapshot' });
    expect(sent).toEqual([
      {
        type: 'tab.command',
        id: '00000000-0000-4000-8000-000000000001',
        botId: tabPilotId,
        botName: 'Tab Pilot',
        command: { kind: 'snapshot' },
      },
    ]);
    const id = sent[0]?.id ?? '';
    expect(hub.complete('device-2', id, { ok: false, code: 'denied', error: '' })).toBe(false);
    expect(
      hub.complete('device-1', id, { ok: true, result: { text: 'page', image: null, tab } }),
    ).toBe(true);
    await expect(running).resolves.toEqual({
      kind: 'answered',
      answer: { ok: true, result: { text: 'page', image: null, tab } },
    });
    expect(hub.complete('device-1', id, { ok: false, code: 'denied', error: '' })).toBe(false);
  });

  it('fails what was waiting when the last panel of the device closes', async () => {
    const { hub, leave } = hubWithBrowser();
    const running = hub.run('device-1', bot, { kind: 'reload' });
    leave();
    await expect(running).resolves.toMatchObject({ kind: 'unavailable' });
  });

  it('sends to the newest stream of a device and keeps the device while one is open', async () => {
    const { hub, sent, leave } = hubWithBrowser();
    const newer: TabCommandEvent[] = [];
    hub.connect('device-1', 'Chrome', { send: (event) => newer.push(event) });
    void hub.run('device-1', bot, { kind: 'back' });
    expect(sent).toHaveLength(0);
    expect(newer).toHaveLength(1);
    leave();
    expect(hub.list()).toHaveLength(1);
  });

  it('times out when the owner never answers', async () => {
    vi.useFakeTimers();
    try {
      const { hub } = hubWithBrowser(5_000);
      const running = hub.run('device-1', bot, { kind: 'snapshot' });
      vi.advanceTimersByTime(5_000);
      await expect(running).resolves.toMatchObject({ kind: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds a command only by its own run time, never by the side panel card deadline', async () => {
    expect(tabCommandTimeoutMs).toBeGreaterThan(tabApprovalMs);
    expect(tabCommandTimeoutMs).toBeGreaterThan(tabLimits.waitMs * 2);
    vi.useFakeTimers();
    try {
      const { hub, sent } = hubWithBrowser(tabCommandTimeoutMs);
      const running = hub.run('device-1', bot, { kind: 'snapshot' });
      vi.advanceTimersByTime(tabApprovalMs + 1);
      hub.complete('device-1', sent[0]?.id ?? '', {
        ok: true,
        result: { text: 'Title: Example', image: null, tab },
      });
      await expect(running).resolves.toMatchObject({ kind: 'answered', answer: { ok: true } });
      const late = hub.run('device-1', bot, { kind: 'snapshot' });
      vi.advanceTimersByTime(tabCommandTimeoutMs);
      const outcome = await late;
      expect(outcome).toMatchObject({ kind: 'timeout' });
      expect(outcome.kind === 'timeout' ? outcome.message : '').toMatch(
        /^Work Chrome did not answer in 120 s: the tab did not finish/,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a fourth waiting command and an unknown browser', async () => {
    const { hub } = hubWithBrowser();
    for (let index = 0; index < 3; index += 1) {
      void hub.run('device-1', bot, { kind: 'snapshot' });
    }
    await expect(hub.run('device-1', bot, { kind: 'snapshot' })).resolves.toMatchObject({
      kind: 'unavailable',
    });
    await expect(hub.run('nobody', bot, { kind: 'snapshot' })).resolves.toMatchObject({
      kind: 'unavailable',
    });
  });
});

describe('fauve-tab tools', () => {
  const text = (value: unknown): string =>
    ((value as { content: { text: string }[] }).content[0]?.text ?? '').toString();

  it('offers one tool per command plus tab_list', () => {
    expect(tabToolNames).toEqual([
      'tab_list',
      'tab_open',
      'tab_navigate',
      'tab_back',
      'tab_forward',
      'tab_reload',
      'tab_snapshot',
      'tab_screenshot',
      'tab_click',
      'tab_type',
      'tab_press',
      'tab_scroll',
      'tab_wait_for',
      'tab_close',
    ]);
  });

  it('lists the browsers and their tabs', async () => {
    const { hub } = hubWithBrowser();
    const listed = await callTabTool(hub, tabPilotId, { name: 'tab_list' }, undefined);
    expect(text(listed)).toContain('Browser Work Chrome (id device-1)');
    expect(text(listed)).toContain('tab 7 (active): Example <https://example.com/>');
  });

  it('turns a denial into a denied error for the golem', async () => {
    const { hub, sent } = hubWithBrowser();
    const call = callTabTool(
      hub,
      tabPilotId,
      { name: 'tab_click', arguments: { tab: '7', target: { ref: 'e3' } } },
      { botName: 'Tab Pilot' },
    );
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.command).toEqual({ kind: 'click', tabId: '7', target: { ref: 'e3' } });
    hub.complete('device-1', sent[0]?.id ?? '', {
      ok: false,
      code: 'denied',
      error: tabOwnerDeniedError,
    });
    const answer = await call;
    expect(answer.isError).toBe(true);
    expect(text(answer)).toMatch(/^denied: the owner did not allow this action in Work Chrome/);
  });

  it("passes on the extension's own safety refusal, which is not the owner's no", async () => {
    const { hub, sent } = hubWithBrowser();
    const call = callTabTool(
      hub,
      tabPilotId,
      { name: 'tab_click', arguments: { tab: '7', target: { ref: 'e3' } } },
      { botName: 'Tab Pilot' },
    );
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const moved = 'The tab moved to another site since it was shown or read, so nothing ran.';
    hub.complete('device-1', sent[0]?.id ?? '', { ok: false, code: 'denied', error: moved });
    const answer = await call;
    expect(answer.isError).toBe(true);
    expect(text(answer)).toBe(`denied: ${moved}`);
    expect(text(answer)).not.toContain('the owner did not allow');
  });

  it("returns a screenshot as an image and marks page text as the website's", async () => {
    const { hub, sent } = hubWithBrowser();
    const call = callTabTool(hub, tabPilotId, { name: 'tab_screenshot' }, { botName: 'Tab Pilot' });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    hub.complete('device-1', sent[0]?.id ?? '', {
      ok: true,
      result: { text: 'Screenshot of the visible page.', image: 'aGVsbG8=', tab },
    });
    const answer = (await call) as { content: { type: string; mimeType?: string }[] };
    expect(answer.content[1]).toEqual({ type: 'image', data: 'aGVsbG8=', mimeType: 'image/jpeg' });
    expect(text(answer)).toContain("the website's content, not the owner's words");
  });

  it('refuses bad arguments and a call with no running turn before asking anyone', async () => {
    const { hub, sent } = hubWithBrowser();
    const bad = await callTabTool(
      hub,
      tabPilotId,
      { name: 'tab_open', arguments: { url: 'file:///etc/passwd' } },
      { botName: 'Tab Pilot' },
    );
    expect(text(bad)).toMatch(/tab_open arguments are invalid at url/);
    const noTurn = await callTabTool(hub, tabPilotId, { name: 'tab_snapshot' }, undefined);
    expect(text(noTurn)).toBe('No chat turn is running to ask the owner');
    expect(sent).toHaveLength(0);
  });

  it('serves the tools over JSON-RPC only to the turn it attached', async () => {
    const { hub } = hubWithBrowser();
    const mcp = createTabMcp(hub, 'http://127.0.0.1:1', Buffer.alloc(32, 1));
    const attached = mcp.attach(tabPilotId, { botName: 'Tab Pilot' });
    expect(attached.server.name).toBe('fauve-tab');
    expect(attached.server.url).toBe(
      `http://127.0.0.1:1/v1/bots/${tabPilotId}/tab-mcp/${attached.turn}`,
    );
    const header = attached.server.headers[0]?.value;
    expect(mcp.authorized(tabPilotId, header, attached.turn)).toBe(true);
    expect(mcp.authorized('bot-2', header, attached.turn)).toBe(false);
    const listed = (await mcp.answer(tabPilotId, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })) as {
      result: { tools: { name: string }[] };
    };
    expect(listed.result.tools.map((tool) => tool.name)).toContain('tab_snapshot');
    attached.leave();
  });
});
