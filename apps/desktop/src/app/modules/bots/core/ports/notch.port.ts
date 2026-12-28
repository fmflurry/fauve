import type { Observable } from 'rxjs';
import type { NotchNotice } from '@/modules/bots/core/rules/notch-notice';

export type NotchEvent =
  | { readonly type: 'reply'; readonly payload: unknown }
  | { readonly type: 'open'; readonly payload: unknown }
  | { readonly type: 'focus' };

export abstract class NotchPort {
  abstract available(): boolean;
  abstract windowFocused(): Observable<boolean>;
  abstract show(notice: NotchNotice): Observable<void>;
  abstract hide(): Observable<void>;
  abstract events(): Observable<NotchEvent>;
}

export abstract class NotchWindowPort {
  abstract current(): Observable<{ readonly notice: unknown; readonly topInset: number }>;
  abstract notices(): Observable<unknown>;
  abstract reply(botId: string, text: string): Observable<void>;
  abstract open(botId: string): Observable<void>;
  abstract dismiss(): Observable<void>;
  abstract layout(body: number): Observable<void>;
}
