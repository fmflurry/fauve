import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter, take } from 'rxjs';
import type { PushSubscriptionRequest, PushTarget } from '@fauve/shared';
import { BrowserPushPort } from '@/modules/bots/core/ports/browser-push.port';

@Injectable()
export class BrowserPushAdapter extends BrowserPushPort {
  private readonly router = inject(Router);

  supported(): boolean {
    return (
      typeof window !== 'undefined' &&
      window.isSecureContext &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
    );
  }

  granted(): boolean {
    return this.supported() && Notification.permission === 'granted';
  }

  async requestPermission(): Promise<boolean> {
    return (await Notification.requestPermission()) === 'granted';
  }

  async subscribe(publicKey: string): Promise<PushSubscriptionRequest> {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    const registration = await navigator.serviceWorker.ready;
    const key = base64UrlBytes(publicKey);
    const held = await registration.pushManager.getSubscription();
    if (held !== null && sameBytes(held.options.applicationServerKey, key)) {
      return request(held);
    }
    await held?.unsubscribe();
    return request(
      await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      }),
    );
  }

  launchBot(): string | null {
    const botId = new URL(window.location.href).searchParams.get('bot');
    if (botId === null) {
      return null;
    }
    const strip = () =>
      void this.router.navigate([], {
        queryParams: { bot: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    if (this.router.navigated) {
      strip();
    } else {
      this.router.events
        .pipe(
          filter((event) => event instanceof NavigationEnd),
          take(1),
        )
        .subscribe(strip);
    }
    return idPattern.test(botId) ? botId : null;
  }

  onTap(handler: (botId: string | null, target?: PushTarget) => void): () => void {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return () => undefined;
    }
    const listen = (event: MessageEvent<unknown>) => {
      const data = event.data as { type?: unknown; botId?: unknown; target?: unknown } | null;
      if (data?.type !== 'fauve.open-bot') {
        return;
      }
      const botId = validId(data.botId) ? data.botId : null;
      const target = readTarget(data.target);
      if (botId !== null || target !== undefined) {
        handler(botId, target);
        event.ports[0]?.postMessage('received');
      }
    };
    navigator.serviceWorker.addEventListener('message', listen);
    return () => navigator.serviceWorker.removeEventListener('message', listen);
  }
}

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readTarget(value: unknown): PushTarget | undefined {
  const target = value as Partial<PushTarget> | null;
  if (
    target?.kind === 'agenda' &&
    typeof target.day === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(target.day)
  )
    return { kind: 'agenda', day: target.day };
  if (target?.kind === 'channel' && validId(target.channelId)) {
    return { kind: 'channel', channelId: target.channelId };
  }
  if (target?.kind === 'card' && validId(target.boardId) && validId(target.cardId)) {
    return { kind: 'card', boardId: target.boardId, cardId: target.cardId };
  }
  return undefined;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}

function request(subscription: PushSubscription): PushSubscriptionRequest {
  const json = subscription.toJSON();
  const p256dh = json.keys?.['p256dh'];
  const auth = json.keys?.['auth'];
  if (json.endpoint === undefined || p256dh === undefined || auth === undefined) {
    throw new Error('This browser gave an incomplete push subscription');
  }
  return { endpoint: json.endpoint, keys: { p256dh, auth } };
}

function sameBytes(held: ArrayBuffer | null, key: Uint8Array): boolean {
  if (held === null || held.byteLength !== key.byteLength) {
    return false;
  }
  const bytes = new Uint8Array(held);
  return bytes.every((value, index) => value === key[index]);
}

function base64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
