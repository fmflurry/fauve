import type { HostMcpStatus } from '@fauve/shared';
import { Store } from 'flurryx';

interface HostMcpStoreConfig {
  SERVERS: HostMcpStatus[];
}

export const HostMcpStore = Store.for<HostMcpStoreConfig>().build({ historyLimit: 0 });
