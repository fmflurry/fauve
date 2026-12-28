// Call turns still need their request IDs for routing, steering and delivery.
// Keep the original rows for that machinery, including the channel listener.
export function chatHistory<T extends { id: string; spoken?: true; replyToId?: string | null }>(
  rows: readonly T[],
): readonly T[] {
  if (!rows.some((row) => row.spoken)) return rows;
  const hidden = new Set(rows.filter((row) => row.spoken).map((row) => row.id));
  return rows
    .filter((row) => !row.spoken)
    .map((row) => {
      if (!row.replyToId || !hidden.has(row.replyToId)) return row;
      const visible = { ...row };
      delete visible.replyToId;
      return visible;
    });
}
