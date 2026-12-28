export function outboxKey(connectionId: string | null): string {
  return `fauve.outbox.${connectionId ?? 'none'}`;
}
