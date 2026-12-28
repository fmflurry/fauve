import type { BrowserCopyResult, BrowserInput, BrowserTab } from '@fauve/shared';
import type { Observable } from 'rxjs';

export type LiveFrame = {
  readonly jpeg: string;
  readonly url: string | null;
  readonly tabId: string | null;
};

export type LiveTab = BrowserTab;

export type LiveEvent =
  | ({ readonly type: 'frame' } & LiveFrame)
  | {
      readonly type: 'tabs';
      readonly tabs: readonly LiveTab[];
      readonly activeId: string | null;
    };

export abstract class BrowserLivePort {
  abstract live(botId: string): Observable<LiveEvent>;
  abstract send(botId: string, input: BrowserInput): Observable<void>;
  abstract copy(
    botId: string,
    request: { readonly cut?: boolean; readonly tabId?: string },
  ): Observable<BrowserCopyResult>;
}
