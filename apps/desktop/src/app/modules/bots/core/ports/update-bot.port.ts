import type { Observable } from 'rxjs';
import type {
  BotAppearance,
  GolemCapability,
  NotificationLevel,
  ProviderFallbackEntry,
} from '@fauve/shared';
import type { Bot } from '@/modules/bots/core/models/bot.model';

export type BotUpdate = {
  name?: string;
  pinned?: boolean;
  group?: string | null;
  description?: string | null;
  appearance?: BotAppearance | null;
  agent?: string | null;
  model?: string | null;
  effort?: string | null;
  notificationLevel?: NotificationLevel;
  notificationGuidance?: string | null;
  providerFallback?: boolean | null;
  providerFallbacks?: ProviderFallbackEntry[] | null;
  orchestration?: boolean | null;
  contextCompactAt?: number | null;
  contextAutoCompact?: boolean;
  capabilities?: GolemCapability[];
  read?: boolean;
};

export abstract class UpdateBotPort {
  abstract update(botId: string, patch: BotUpdate): Observable<Bot>;
  abstract deleteBot(botId: string): Observable<void>;
}
