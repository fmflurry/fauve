/* global self, MessageChannel, URL, setTimeout, clearTimeout */
function pushData(event) {
  try {
    return event.data ? event.data.json() : {};
  } catch {
    return { body: event.data ? event.data.text() : '' };
  }
}

self.addEventListener('push', (event) => {
  const data = pushData(event);
  event.waitUntil(
    self.registration.showNotification(data.title || 'Fauve', {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      ...(data.botId && data.target?.kind !== 'agenda' ? { tag: data.botId, renotify: true } : {}),
      data: { botId: data.botId, target: data.target },
    }),
  );
});

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = (id) => typeof id === 'string' && idPattern.test(id);

function destination(botId, target) {
  if (
    target?.kind === 'agenda' &&
    typeof target.day === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(target.day)
  )
    return `/plugins?plugin=fauve.agenda&day=${target.day}`;
  if (target?.kind === 'channel' && validId(target.channelId)) {
    return `/channels/${target.channelId}`;
  }
  if (target?.kind === 'card' && validId(target.boardId) && validId(target.cardId)) {
    return `/boards/${target.boardId}?cardId=${target.cardId}`;
  }
  return validId(botId) ? `/?bot=${botId}` : '/';
}

const receiptTimeoutMs = 2000;
let latestTap = 0;

async function deliver(page, url, { botId, target }, tap) {
  if (tap !== latestTap || (!validId(botId) && destination(null, target) === '/')) return true;
  const { port1, port2 } = new MessageChannel();
  let timeout;
  try {
    const received = await new Promise((resolve) => {
      timeout = setTimeout(() => resolve(false), receiptTimeoutMs);
      port1.onmessage = (event) => resolve(event.data === 'received');
      page.postMessage({ type: 'fauve.open-bot', botId, target }, [port2]);
    });
    if (received || tap !== latestTap) return true;
    return Boolean(await page.navigate(url));
  } finally {
    clearTimeout(timeout);
    port1.close();
  }
}

async function openNotification(data, tap) {
  const url = new URL(destination(data.botId, data.target), self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const page = windows.find((client) => client.frameType !== 'nested');
  if (tap !== latestTap) return;
  if (page) {
    const delivered = await page
      .focus()
      .then(() => deliver(page, url, data, tap))
      .catch(() => false);
    if (delivered || tap !== latestTap) return;
  }
  const launched = await self.clients.openWindow(url);
  if (launched && launched.url !== url) {
    await deliver(launched, url, data, tap);
  }
}

self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data ?? {};
  event.notification.close();
  event.waitUntil(openNotification(data, ++latestTap));
});
