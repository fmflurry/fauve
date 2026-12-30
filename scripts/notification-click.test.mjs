import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { clearTimeout, setTimeout } from 'node:timers';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { MessageChannel } from 'node:worker_threads';

const worker = readFileSync(new URL('../apps/desktop/public/sw.js', import.meta.url), 'utf8');
const botId = 'd0c70601-6013-4b07-8000-000000000001';
const channelId = '00000000-0000-4000-8000-000000000002';
const boardId = '00000000-0000-4000-8000-000000000003';
const cardId = '00000000-0000-4000-8000-000000000004';
const origin = 'https://phone.example';

async function tap(target, windows = [], launched, notificationBotId = botId) {
  const handlers = {};
  const opened = [];
  let notification;
  const self = {
    location: { origin },
    addEventListener: (type, handler) => (handlers[type] = handler),
    registration: {
      showNotification: async (_, options) => (notification = options),
    },
    clients: {
      matchAll: async () => windows,
      openWindow: async (url) => {
        opened.push(new URL(url, origin).href);
        return launched;
      },
    },
  };
  runInNewContext(worker, { self, URL, MessageChannel, setTimeout, clearTimeout });
  let done;
  const waitUntil = (pending) => (done = pending);
  handlers.push({ data: { json: () => ({ botId: notificationBotId, target }) }, waitUntil });
  await done;
  handlers.notificationclick({ notification: { ...notification, close() {} }, waitUntil });
  await done;
  return opened;
}

test('a cold launch keeps the channel or card that produced the notification', async () => {
  assert.deepEqual(await tap({ kind: 'channel', channelId }), [origin + '/channels/' + channelId]);
  assert.deepEqual(await tap({ kind: 'card', boardId, cardId }), [
    origin + '/boards/' + boardId + '?cardId=' + cardId,
  ]);
  assert.deepEqual(await tap({ kind: 'channel', channelId: '../settings' }), [
    origin + '/?bot=' + botId,
  ]);
});

test('the worker wakes the page before handing it the tap and accepts its receipt', async () => {
  const calls = [];
  const page = {
    focus: async () => {
      calls.push('focus');
      return page;
    },
    postMessage: (data, ports) => {
      calls.push(data.target?.channelId);
      ports?.[0].postMessage('received');
    },
  };
  assert.deepEqual(await tap({ kind: 'channel', channelId }, [page]), []);
  assert.deepEqual(calls, ['focus', channelId]);
});

test('a discarded phone window cannot swallow a chat tap', async () => {
  const page = {
    focus: async () => {
      throw new Error('gone');
    },
    postMessage() {},
  };
  assert.deepEqual(await tap(undefined, [page]), [origin + '/?bot=' + botId]);
});

test('an unresponsive window gets the launch URL when no listener receives the tap', async () => {
  const navigated = [];
  const page = {
    focus: async () => page,
    postMessage() {},
    navigate: async (url) => {
      navigated.push(new URL(url, origin).href);
      return page;
    },
  };
  assert.deepEqual(await tap(undefined, [page]), []);
  assert.deepEqual(navigated, [origin + '/?bot=' + botId]);
});

test('a phone that restores the home URL on launch still receives the requested destination', async () => {
  const calls = [];
  const restored = {
    url: origin + '/',
    postMessage: (data, [receipt]) => {
      calls.push(data.target?.channelId);
      receipt.postMessage('received');
    },
  };
  await tap({ kind: 'channel', channelId }, [], restored);
  assert.deepEqual(calls, [channelId]);
});

test('a target notification without a botId still delivers to an open window', async () => {
  const calls = [];
  const page = {
    focus: async () => page,
    postMessage: (data, [receipt]) => {
      calls.push(data.target);
      receipt.postMessage('received');
    },
  };
  assert.deepEqual(
    await tap({ kind: 'agenda', day: '2026-12-30' }, [page], undefined, undefined),
    [],
  );
  assert.deepEqual(calls, [{ kind: 'agenda', day: '2026-12-30' }]);
});
