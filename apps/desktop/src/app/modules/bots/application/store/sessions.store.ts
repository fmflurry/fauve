import type { GolemSession, SessionList } from '@fauve/shared';
import { Store } from 'flurryx';

interface SessionsStoreConfig {
  SESSIONS: { readonly botId: string; readonly list: SessionList };
  FOUND: { readonly botId: string; readonly sessions: GolemSession[] };
}

export const SessionsStore = Store.for<SessionsStoreConfig>().build({ historyLimit: 0 });
