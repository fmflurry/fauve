import type {
  ActivityChanged,
  ApprovalEventStatus,
  BotContext,
  BotTurnsEvent,
  ComputerControl,
  Place,
} from '@fauve/shared';
import type { Observable } from 'rxjs';

export type BotEvent =
  | { readonly type: 'open' }
  | { readonly type: 'changed'; readonly botId: string }
  | { readonly type: 'working'; readonly botId: string; readonly working: boolean }
  | ({ readonly type: 'turns' } & Omit<BotTurnsEvent, 'type'>)
  | {
      readonly type: 'approval';
      readonly botId: string;
      readonly approvalId: string;
      readonly status: ApprovalEventStatus;
    }
  | { readonly type: 'board'; readonly boardId: string }
  | { readonly type: 'sessions'; readonly botId: string }
  | { readonly type: 'plugins' }
  | { readonly type: 'shopping' }
  | { readonly type: 'sketches' }
  | { readonly type: 'channel'; readonly channelId: string }
  | { readonly type: 'context'; readonly botId: string; readonly context: BotContext }
  | { readonly type: 'computer'; readonly botId: string; readonly control: ComputerControl }
  | { readonly type: 'activity'; readonly counts: ActivityChanged }
  | { readonly type: 'show'; readonly place: Place };

export abstract class BotEventsPort {
  abstract events(): Observable<BotEvent>;
}
