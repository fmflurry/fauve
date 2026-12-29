import type { KeyedResourceData } from 'flurryx';
import { Store } from 'flurryx';
import type { MailOpenOutcome } from '@/modules/bots/core/rules/mail-open';

interface MailOpenStoreConfig {
  OPENS: KeyedResourceData<string, MailOpenOutcome>;
}

export const MailOpenStore = Store.for<MailOpenStoreConfig>().build({ historyLimit: 0 });
