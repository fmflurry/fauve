import {
  tabApprovalMs,
  tabOwnerDeniedError,
  type ClientTab,
  type TabCommandEvent,
} from '@fauve/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { TabApprovals } from '../sidepanel/TabApprovals';
import {
  decideAsk,
  deniedAnswer,
  dropAsks,
  enqueueAsk,
  expireAsks,
  finishAsk,
  noTabAsks,
  webOrigin,
} from './tab-approvals';
import {
  isTabHoldRequest,
  readTabRunAnswer,
  readTabRunReply,
  readTabRunRequest,
  tabHoldRequest,
  tabRunRequest,
} from './tab-messages';

const tabs: ClientTab[] = [
  { id: '3', url: 'https://shop.example/', title: 'Shop', active: true },
  { id: '4', url: 'https://mail.example/', title: '', active: false },
];

function event(id: number, command: TabCommandEvent['command']): TabCommandEvent {
  return {
    type: 'tab.command',
    id: `00000000-0000-4000-8000-00000000000${id}`,
    botId: 'bot-1',
    botName: 'Scout',
    command,
  };
}

describe('tab approvals', () => {
  it('shows what the command does and on which page', () => {
    const state = enqueueAsk(
      noTabAsks,
      event(1, { kind: 'click', target: { ref: 'e2' } }),
      tabs,
      0,
    );
    expect(state.asks[0]).toMatchObject({
      botName: 'Scout',
      summary: 'Click [e2]',
      where: 'Shop — https://shop.example/',
      expiresAt: tabApprovalMs,
    });
    const named = enqueueAsk(noTabAsks, event(2, { kind: 'reload', tabId: '4' }), tabs, 0);
    expect(named.asks[0]?.where).toBe('https://mail.example/');
    const open = enqueueAsk(
      noTabAsks,
      event(3, { kind: 'open', url: 'https://a.example/' }),
      tabs,
      0,
    );
    expect(open.asks[0]?.where).toBeNull();
  });

  it('freezes the tab the card shows, so Allow cannot land on another one', () => {
    const one = event(1, { kind: 'click', target: { ref: 'e2' } });
    const queued = enqueueAsk(noTabAsks, one, tabs, 0);
    expect(decideAsk(queued, one.id, 'allow').run).toEqual({
      command: { kind: 'click', target: { ref: 'e2' }, tabId: '3' },
      origin: 'https://shop.example',
    });
    const named = enqueueAsk(noTabAsks, event(2, { kind: 'reload', tabId: '4' }), tabs, 0);
    expect(named.asks[0]?.run).toEqual({
      command: { kind: 'reload', tabId: '4' },
      origin: 'https://mail.example',
    });
    const none = enqueueAsk(noTabAsks, event(3, { kind: 'snapshot' }), [], 0);
    expect(none.asks[0]).toMatchObject({ where: 'the active tab', run: { origin: null } });
    expect(none.asks[0]?.run.command).toEqual({ kind: 'snapshot' });
  });

  it('reads only http and https origins', () => {
    expect(webOrigin('https://a.example:8443/x?y#z')).toBe('https://a.example:8443');
    expect(webOrigin('chrome://newtab/')).toBeNull();
    expect(webOrigin('not a url')).toBeNull();
  });

  it('takes one event once', () => {
    const one = event(1, { kind: 'snapshot' });
    const state = enqueueAsk(enqueueAsk(noTabAsks, one, tabs, 0), one, tabs, 0);
    expect(state.asks).toHaveLength(1);
  });

  it('runs nothing until the owner allows, and then only that command', () => {
    const first = event(1, { kind: 'snapshot' });
    const second = event(2, { kind: 'back' });
    let state = enqueueAsk(enqueueAsk(noTabAsks, first, tabs, 0), second, tabs, 0);
    const allowed = decideAsk(state, first.id, 'allow');
    expect(allowed.run).toEqual({
      command: { kind: 'snapshot', tabId: '3' },
      origin: 'https://shop.example',
    });
    expect(allowed.answer).toBeNull();
    state = allowed.state;
    expect(state.running).toBe(first.id);
    expect(decideAsk(state, first.id, 'allow').run).toBeNull();
    expect(decideAsk(state, second.id, 'allow').run).toBeNull();
    state = finishAsk(state, first.id);
    expect(state).toEqual({ asks: [state.asks[0]], running: null });
    expect(decideAsk(state, second.id, 'allow').run?.command).toEqual({
      kind: 'back',
      tabId: '3',
    });
  });

  it('answers a denial as denied and runs nothing', () => {
    const one = event(1, { kind: 'type', target: { ref: 'e1' }, text: 'secret', submit: true });
    const denied = decideAsk(enqueueAsk(noTabAsks, one, tabs, 0), one.id, 'deny');
    expect(denied.run).toBeNull();
    expect(denied.answer).toEqual(deniedAnswer);
    expect(denied.answer).toMatchObject({ ok: false, code: 'denied', error: tabOwnerDeniedError });
    expect(denied.state.asks).toHaveLength(0);
    expect(decideAsk(denied.state, one.id, 'deny').answer).toBeNull();
  });

  it('expires cards nobody answered, but not the running one', () => {
    const first = event(1, { kind: 'snapshot' });
    const second = event(2, { kind: 'snapshot' });
    let state = enqueueAsk(enqueueAsk(noTabAsks, first, tabs, 0), second, tabs, 10);
    state = decideAsk(state, first.id, 'allow').state;
    expect(expireAsks(state, tabApprovalMs - 1).expired).toEqual([]);
    const expired = expireAsks(state, tabApprovalMs + 10);
    expect(expired.expired).toEqual([second.id]);
    expect(expired.state.asks.map((ask) => ask.id)).toEqual([first.id]);
  });

  it('drops every waiting card when the stream closes, keeping the running one', () => {
    const first = event(1, { kind: 'snapshot' });
    const second = event(2, { kind: 'snapshot' });
    const state = enqueueAsk(enqueueAsk(noTabAsks, first, tabs, 0), second, tabs, 0);
    expect(dropAsks(state)).toEqual(noTabAsks);
    const running = decideAsk(state, first.id, 'allow').state;
    expect(dropAsks(running).asks.map((ask) => ask.id)).toEqual([first.id]);
  });
});

describe('tab approval card', () => {
  it('shows the oldest card with Allow once and Deny, and counts the rest', () => {
    const state = enqueueAsk(
      enqueueAsk(noTabAsks, event(1, { kind: 'navigate', url: 'https://b.example/' }), tabs, 0),
      event(2, { kind: 'snapshot' }),
      tabs,
      0,
    );
    const html = renderToStaticMarkup(
      createElement(TabApprovals, { asks: state, onDecide: () => undefined }),
    );
    expect(html).toContain('Scout wants to use this browser');
    expect(html).toContain('Go to https://b.example/');
    expect(html).toContain('Allow once');
    expect(html).toContain('Deny');
    expect(html).not.toContain('Always');
    expect(html).toContain('One more action waits.');
  });

  it('shows Running instead of the buttons once allowed, and nothing with no card', () => {
    const one = event(1, { kind: 'snapshot' });
    const running = decideAsk(enqueueAsk(noTabAsks, one, tabs, 0), one.id, 'allow').state;
    const html = renderToStaticMarkup(
      createElement(TabApprovals, { asks: running, onDecide: () => undefined }),
    );
    expect(html).toContain('Running…');
    expect(html).not.toContain('Allow once');
    expect(
      renderToStaticMarkup(
        createElement(TabApprovals, { asks: noTabAsks, onDecide: () => undefined }),
      ),
    ).toBe('');
  });
});

describe('panel to service worker messages', () => {
  it('carries a valid command only', () => {
    expect(readTabRunRequest(tabRunRequest({ kind: 'snapshot' }))).toEqual({
      command: { kind: 'snapshot' },
      origin: null,
    });
    expect(
      readTabRunRequest(tabRunRequest({ kind: 'reload', tabId: '3' }, 'https://a.example')),
    ).toEqual({ command: { kind: 'reload', tabId: '3' }, origin: 'https://a.example' });
    expect(
      readTabRunRequest({ kind: 'fauve-tab-run', command: { kind: 'snapshot' }, origin: 3 }),
    ).toBeNull();
    expect(isTabHoldRequest(tabHoldRequest())).toBe(true);
    expect(isTabHoldRequest(tabRunRequest({ kind: 'snapshot' }))).toBe(false);
    expect(readTabRunRequest({ kind: 'fauve-tab-run', command: { kind: 'drag' } })).toBeNull();
    expect(readTabRunRequest({ kind: 'other' })).toBeNull();
  });

  it('reads the reply with its secret-field note, masking when the note is missing', () => {
    const answer = { ok: true, result: { text: 'x', image: null, tab: null } };
    expect(readTabRunReply({ answer, secretField: false })).toEqual({ answer, secretField: false });
    expect(readTabRunReply({ answer, secretField: 'no' })).toEqual({ answer, secretField: null });
    expect(readTabRunReply(null)).toMatchObject({
      answer: { ok: false, code: 'failed' },
      secretField: null,
    });
  });

  it('turns a missing or broken answer into a failure', () => {
    expect(readTabRunAnswer(undefined)).toMatchObject({ ok: false, code: 'failed' });
    expect(readTabRunAnswer({ ok: true, result: { text: 'x', image: null, tab: null } })).toEqual({
      ok: true,
      result: { text: 'x', image: null, tab: null },
    });
  });
});
