import type { DeviceDescriptor } from '@fauve/shared';
import { Store } from 'flurryx';

interface DeviceOriginStoreConfig {
  DEVICE: DeviceDescriptor | null;
}

export const DeviceOriginStore = Store.for<DeviceOriginStoreConfig>().build({ historyLimit: 0 });
