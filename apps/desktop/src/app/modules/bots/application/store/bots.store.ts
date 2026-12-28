import type { KeyedResourceData } from 'flurryx';
import { Store } from 'flurryx';
import type { Bot, ChatMessage } from '@/modules/bots/core/models/bot.model';

interface BotsStoreConfig {
  BOTS: Bot[];
  MESSAGES: KeyedResourceData<string, ChatMessage[]>;
}

export const BotsStore = Store.for<BotsStoreConfig>().build({ historyLimit: 0 });
