export { botsRoutes } from '@/modules/bots/routes';
export type { Bot, ChatMessage } from '@/modules/bots/core/models/bot.model';
export {
  draftLength,
  overWholeChips,
  selectedDraftLength,
  withoutHolders,
} from '@/modules/bots/presentation/chat-composer/rich-draft';
