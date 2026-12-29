import { z } from 'zod';

/** The parts of the app a companion golem presents beside itself. */
export const placeKinds = ['threads', 'boards', 'channels', 'sketches', 'plugins'] as const;
export type PlaceKind = (typeof placeKinds)[number];

/** One part of the app: the whole list when `id` is null, one entry of it otherwise. */
export const placeSchema = z.strictObject({
  kind: z.enum(placeKinds),
  id: z.string().min(1).max(100).nullable(),
});
export type Place = z.infer<typeof placeSchema>;

/** Only a specific open board scopes a conversation. */
export function viewedBoard(place: Place | null | undefined): string | undefined {
  return place?.kind === 'boards' ? (place.id ?? undefined) : undefined;
}

/** The query a client adds to `/v1/events` when it opens the places a golem asks to show. */
export const showsPlacesQuery = 'places';

export function parsePlace(value: unknown): Place | null {
  const parsed = placeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
