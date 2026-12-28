import {
  notifies,
  withoutInterfaces,
  type NotificationEvent,
  type PushTarget,
} from '@fauve/shared';
import webpush from 'web-push';
import { seesGolem } from './authorization.js';
import type { BotStore, PushSubscriptionRow, VapidKeys } from './store.js';

export type PushNote = {
  readonly title: string;
  readonly body: string;
  readonly botId: string;
  readonly event: NotificationEvent;
  readonly target?: PushTarget;
  /** The owner has to tap a card. */
  readonly card?: true;
  /** The answer to what the owner wrote, drew or marked in this golem's own chat. */
  readonly direct?: true;
};
export type Notify = (note: PushNote) => void;

export type PushSend = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: webpush.RequestOptions,
) => Promise<unknown>;

const pushHosts = [
  'push.apple.com',
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
];

export function pushEndpointAllowed(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') {
    return false;
  }
  return pushHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

export function vapidKeys(store: BotStore): VapidKeys {
  const stored = store.readVapidKeys();
  if (stored !== null) {
    return stored;
  }
  store.writeVapidKeys(webpush.generateVAPIDKeys());
  const made = store.readVapidKeys();
  if (made === null) {
    throw new Error('The VAPID keys were not stored');
  }
  return made;
}

const bodyMaxLength = 180;

export function pushBody(text: string): string {
  const flat = withoutInterfaces(text).replace(/\s+/g, ' ').trim();
  return flat.length <= bodyMaxLength ? flat : `${flat.slice(0, bodyMaxLength - 1)}…`;
}

export function createPushNotifier(
  store: BotStore,
  options: { subject: string; send?: PushSend; log?: (line: string) => void },
): Notify {
  const send: PushSend =
    options.send ?? ((sub, payload, opts) => webpush.sendNotification(sub, payload, opts));
  return (note) => {
    try {
      const level = store.getBot(note.botId)?.notificationLevel ?? 'full';
      if (!notifies(level, note.event)) {
        return;
      }
      const subscriptions = store.listPushSubscriptions();
      if (subscriptions.length === 0) {
        return;
      }
      const keys = vapidKeys(store);
      const payload = JSON.stringify({
        title: note.title,
        body: pushBody(note.body),
        botId: note.botId,
        target: note.target,
      });
      for (const row of subscriptions) {
        const access = store.memberAccess(row.deviceId);
        if (access === null || (note.target && !access.owner) || !seesGolem(access, note.botId)) {
          continue;
        }
        void deliver(store, send, row, payload, keys, options).catch(() => undefined);
      }
    } catch {
      options.log?.('push skipped: the store could not be read');
    }
  };
}

async function deliver(
  store: BotStore,
  send: PushSend,
  row: PushSubscriptionRow,
  payload: string,
  keys: VapidKeys,
  options: { subject: string; log?: (line: string) => void },
): Promise<void> {
  try {
    await send({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, {
      vapidDetails: {
        subject: options.subject,
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
      },
      TTL: 24 * 60 * 60,
      urgency: 'high',
      timeout: 10_000,
    });
  } catch (error) {
    const status = (error as { statusCode?: unknown }).statusCode;
    if (status === 404 || status === 410) {
      store.deletePushSubscription(row.endpoint);
      return;
    }
    options.log?.(`push failed (${typeof status === 'number' ? status : 'network'})`);
  }
}
