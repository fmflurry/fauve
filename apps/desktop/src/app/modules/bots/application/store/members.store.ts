import type { Me, Member } from '@fauve/shared';
import { Store } from 'flurryx';

interface MembersStoreConfig {
  ME: Me;
  MEMBERS: Member[];
}

export const MembersStore = Store.for<MembersStoreConfig>().build({ historyLimit: 0 });
