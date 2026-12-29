import type { ServerSettings } from '@fauve/shared';
import { Store } from 'flurryx';

export type ServerBadge = Pick<ServerSettings, 'icon' | 'name'>;

interface ServerIconStoreConfig {
  BADGE: ServerBadge;
}

export const ServerIconStore = Store.for<ServerIconStoreConfig>().build({ historyLimit: 0 });
