import type { Channel, ChannelMessage, ChannelSummary } from '@fauve/shared';
import { Store } from 'flurryx';
import type { ChannelEditDraft } from '@/modules/bots/core/rules/channel-edit';
import type { ChannelOutboxEntry } from '@/modules/bots/core/rules/channel-outbox';

interface ChannelsStoreConfig {
  CHANNELS: readonly ChannelSummary[];
  OPEN_CHANNEL: Channel;
  CARD_CHANNEL: ChannelSummary | null;
  CHANNEL_EDIT: ChannelEditDraft;
  CHANNEL_REPLY: ChannelMessage;
  CHANNEL_OUTBOX: readonly ChannelOutboxEntry[];
}

export const ChannelsStore = Store.for<ChannelsStoreConfig>().build({ historyLimit: 0 });
