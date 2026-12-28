import { z } from 'zod';

export const searchKinds = ['chat', 'channel', 'card'] as const;
export type SearchKind = (typeof searchKinds)[number];

export const searchQueryMinLength = 2;
export const searchQueryMaxLength = 200;
export const searchHitsPerKind = 30;

const excerptSchema = z.object({ before: z.string(), match: z.string(), after: z.string() });

const searchHitSchema = z.object({
  kind: z.enum(searchKinds),
  id: z.string().min(1),
  placeId: z.string().min(1),
  placeName: z.string(),
  author: z.string().nullable(),
  excerpt: excerptSchema,
  createdAt: z.string(),
});

const searchResultSchema = z.object({
  hits: z.array(searchHitSchema),
  partial: z.boolean(),
});

const searchQuerySchema = z.string().trim().min(searchQueryMinLength).max(searchQueryMaxLength);

export type SearchExcerpt = z.infer<typeof excerptSchema>;
export type SearchHit = z.infer<typeof searchHitSchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;

export const parseSearchResult = (value: unknown) => searchResultSchema.safeParse(value);
export const parseSearchQuery = (value: unknown) => searchQuerySchema.safeParse(value);

export function foldText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function searchTerms(query: string): string[] {
  return [...new Set(foldText(query).split(/\s+/).filter(Boolean))].slice(0, 8);
}

function foldedOffsets(text: string): { folded: string; starts: number[] } {
  let folded = '';
  const starts: number[] = [];
  let at = 0;
  for (const char of text) {
    const part = foldText(char);
    for (let index = 0; index < part.length; index += 1) {
      starts.push(at);
    }
    folded += part;
    at += char.length;
  }
  starts.push(text.length);
  return { folded, starts };
}

export function searchExcerpt(text: string, terms: readonly string[]): SearchExcerpt | null {
  const { folded, starts } = foldedOffsets(text);
  const places = terms.map((term) => folded.indexOf(term));
  if (terms.length === 0 || places.some((place) => place === -1)) {
    return null;
  }
  const first = Math.min(...places);
  const term = terms[places.indexOf(first)] ?? '';
  const from = starts[first] ?? 0;
  const to = starts[first + term.length] ?? text.length;
  const flat = (value: string): string => value.replace(/\s+/g, ' ');
  const head = Math.max(0, from - 60);
  const tail = Math.min(text.length, to + 120);
  return {
    before: `${head > 0 ? '…' : ''}${flat(text.slice(head, from)).trimStart()}`,
    match: flat(text.slice(from, to)),
    after: `${flat(text.slice(to, tail)).trimEnd()}${tail < text.length ? '…' : ''}`,
  };
}
