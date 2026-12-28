import type {
  BookmarkChange,
  MessageBookmark,
  AutomationView,
  AutomationDecision,
  FollowUpCommand,
  FollowUpView,
  Recap,
  SearchResult,
} from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class InsightPort {
  abstract bookmarks(botId: string, change?: BookmarkChange): Observable<MessageBookmark[]>;
  abstract automations(owner: string, change?: AutomationDecision): Observable<AutomationView>;
  abstract followUps(command?: FollowUpCommand): Observable<FollowUpView>;
  abstract search(query: string): Observable<SearchResult>;
  abstract recap(sinceIso: string): Observable<Recap>;
}
