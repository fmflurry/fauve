import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { Observable, defer } from 'rxjs';
import { isTauriRuntime } from '@/connection/gateway-connection';
import { NotchPort, NotchWindowPort, type NotchEvent } from '@/modules/bots/core/ports/notch.port';
import type { NotchNotice } from '@/modules/bots/core/rules/notch-notice';

@Injectable()
export class TauriNotchAdapter extends NotchPort {
  available(): boolean {
    return isTauriRuntime();
  }

  windowFocused(): Observable<boolean> {
    return defer(() => getCurrentWebviewWindow().isFocused());
  }

  show(notice: NotchNotice): Observable<void> {
    return defer(() => invoke<void>('notch_show', { notice }));
  }

  hide(): Observable<void> {
    return defer(() => invoke<void>('notch_hide'));
  }

  events(): Observable<NotchEvent> {
    return new Observable<NotchEvent>((subscriber) => {
      const window = getCurrentWebviewWindow();
      const stops: Promise<UnlistenFn>[] = [
        window.listen<unknown>('notch://reply', (event) =>
          subscriber.next({ type: 'reply', payload: event.payload }),
        ),
        window.listen<unknown>('notch://open', (event) =>
          subscriber.next({ type: 'open', payload: event.payload }),
        ),
        window.onFocusChanged(({ payload: focused }) => {
          if (focused) {
            subscriber.next({ type: 'focus' });
          }
        }),
      ];
      return () => {
        for (const stop of stops) {
          void stop.then((unlisten) => unlisten()).catch(() => undefined);
        }
      };
    });
  }
}

@Injectable()
export class TauriNotchWindowAdapter extends NotchWindowPort {
  current(): Observable<{ readonly notice: unknown; readonly topInset: number }> {
    return defer(() => invoke<{ notice: unknown; topInset: number }>('notch_current'));
  }

  notices(): Observable<unknown> {
    return new Observable<unknown>((subscriber) => {
      const stop = getCurrentWebviewWindow().listen<unknown>('notch://notice', (event) =>
        subscriber.next(event.payload),
      );
      return () => {
        void stop.then((unlisten) => unlisten()).catch(() => undefined);
      };
    });
  }

  reply(botId: string, text: string): Observable<void> {
    return defer(() => invoke<void>('notch_reply', { botId, text }));
  }

  open(botId: string): Observable<void> {
    return defer(() => invoke<void>('notch_open', { botId }));
  }

  dismiss(): Observable<void> {
    return defer(() => invoke<void>('notch_hide'));
  }

  layout(body: number): Observable<void> {
    return defer(() => invoke<void>('notch_layout', { body }));
  }
}
