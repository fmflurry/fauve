export const notificationLevels = ['full', 'sparse', 'none'] as const;
export type NotificationLevel = (typeof notificationLevels)[number];

export const notificationGuidanceMaxLength = 500;

export type PushTarget =
  | { readonly kind: 'agenda'; readonly day: string }
  | { readonly kind: 'channel'; readonly channelId: string }
  | { readonly kind: 'card'; readonly boardId: string; readonly cardId: string };

export type NotificationEvent =
  { readonly kind: 'reply'; readonly asked: boolean } | { readonly kind: 'attention' };

export function notifies(level: NotificationLevel, event: NotificationEvent): boolean {
  if (level === 'none') {
    return false;
  }
  if (level === 'full' || event.kind === 'attention') {
    return true;
  }
  return event.asked;
}
