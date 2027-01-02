import { boardCoderDefaults } from './coder.js';
import { z } from 'zod';
import {
  workItemChoiceSchema,
  azureProjectUrlSchema,
  workItemUrlSchema,
  workItemSyncSchema,
  resolutionDefaults,
} from './work-item.js';
import { mentionedNames } from './mentions.js';
import {
  attachmentMaxBytes,
  attachmentMaxPerMessage,
  attachmentNameMaxLength,
} from './protocol.js';
import { isVisibleLine, isVisibleText, stripHiddenText } from './hidden-text.js';

export const boardColumns = [
  'backlog',
  'blocked',
  'todo',
  'running',
  'review',
  'done',
  'failed',
] as const;
export type BoardColumn = (typeof boardColumns)[number];

export const ownerColumns = [
  'backlog',
  'blocked',
  'todo',
  'review',
  'done',
  'failed',
] as const satisfies readonly BoardColumn[];

export const newCardColumns = ['backlog', 'todo'] as const satisfies readonly BoardColumn[];
export type NewCardColumn = (typeof newCardColumns)[number];

export const cardPriorities = ['low', 'normal', 'high', 'urgent'] as const;

export const boardScopes = ['personal', 'work'] as const;
export type BoardScope = (typeof boardScopes)[number];
export const boardGolemsMax = 20;
export const projectGolemsMax = 200;
export type CardPriority = (typeof cardPriorities)[number];

export const cardActivityKinds = [
  'created',
  'updated',
  'moved',
  'run_started',
  'run_finished',
  'archived',
  'restored',
  'deleted',
] as const;
export type CardActivityKind = (typeof cardActivityKinds)[number];

export const boardNameMaxLength = 80;
export const boardDescriptionMaxLength = 400;
export const boardContextMaxLength = 4000;
export const cardTitleMaxLength = 120;
export const cardDescriptionMaxLength = 4000;
export const cardReasonMaxLength = 4000;
export const cardHistoryPageSize = 30;
export const cardFeedbackMaxLength = 2000;
export const cardResultMaxLength = 6000;
export const cardWaitingMaxLength = 300;
export const cardDependenciesMax = 10;
export const cardTagsMax = 3;
export const cardTagMaxLength = 24;
const cardTagMarksMax = 4;
/** What a tag looks like, for the message that refuses one. */
export const cardTagShape = `1 to ${cardTagMaxLength} visible characters, with at most ${cardTagMarksMax} accents on a letter`;
export const boardCardsMax = 200;
export const boardsMax = 50;
export const boardActivityMax = 500;
export const cardActivityDetailMaxLength = 300;

const line = (max: number) =>
  z
    .string()
    .overwrite(stripHiddenText)
    .trim()
    .min(1)
    .max(max)
    .refine(isVisibleLine, 'hidden character');

const text = (max: number) =>
  z.string().overwrite(stripHiddenText).trim().max(max).refine(isVisibleText, 'hidden character');

const id = z.string().min(1).max(100);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const instant = z.iso.datetime({ offset: true });

/** Room for the spaces and hidden characters that cleaning takes out, and for accents typed apart from their letter. */
const typedTagMaxLength = 200;

/** An emoji without its color selector takes the light of its tag, and is one tag however typed. */
function cleanTag(tag: string): string {
  // Composing a long run of marks takes quadratic time, so a tag too long for a card stays as it is.
  if (tag.length > typedTagMaxLength) {
    return tag;
  }
  // A selector between a letter and its accent would keep them apart, so it goes first.
  return stripHiddenText(tag)
    .replace(/[\uFE0E\uFE0F]/g, '')
    .normalize('NFC')
    .replace(/[^\S\n]+/g, ' ')
    .trim();
}

/** Two tags with the same key are one tag, however each was typed. */
export function cardTagKey(tag: string): string {
  return cleanTag(tag).toLowerCase();
}

/** Signs that draw nothing, such as the Hangul fillers, the empty Braille cell and the blank hieroglyphs. */
const blankSigns =
  /[\p{Default_Ignorable_Code_Point}\u2800\uFFFC\u{1D159}\u{13441}\u{13442}]|\u{16FE4}/u;
/**
 * A mark needs a letter to sit on. A pile of marks that take no width draws over what is around the
 * tag; marks that take their own width, as in Burmese, do not pile up.
 */
const looseMarks = new RegExp(`(?:^|\\s)\\p{M}|[\\p{Mn}\\p{Me}]{${cardTagMarksMax + 1}}`, 'u');

const cardTag = z
  .string()
  .overwrite(cleanTag)
  .min(1)
  .max(cardTagMaxLength)
  .refine((tag) => isVisibleLine(tag) && !blankSigns.test(tag), 'hidden character')
  .refine((tag) => !looseMarks.test(tag), 'loose marks');

const cardTags = z
  .array(cardTag)
  .max(cardTagsMax)
  .refine((tags) => new Set(tags.map(cardTagKey)).size === tags.length, 'duplicate tag');

// Recovery is limited to responses. Writes below still use the strict schemas.
// A legacy task can be longer than today's editor allows. Keep the original in
// storage and give older clients a valid preview without splitting a code point.
function boardTextPreview(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const end = limit - 1;
  const last = value.charCodeAt(end - 1);
  return value.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end) + '…';
}

function savedText(limit: number, fallback = '') {
  return z
    .string()
    .catch('')
    .transform((value) => {
      const clean = stripHiddenText(value);
      const text = fallback ? clean.replace(/[\n\r\t]+/g, ' ').trim() || fallback : clean;
      return boardTextPreview(text, limit);
    });
}

// Never invent identifiers or attachment credentials. Isolate only the entry
// that cannot be addressed, retaining the order of its valid neighbours.
function entries<T extends z.ZodType>(schema: T, max?: number) {
  const list = z.array(schema.nullable().catch(null));
  return (max === undefined ? list : list.max(max)).transform((items) =>
    items.filter((item) => item !== null),
  );
}

const savedDate = instant.catch('1970-01-01T00:00:00.000Z');
const savedId = id.nullable().catch(null);
const nonnegative = z.number().int().min(0);
const cardCount = nonnegative.catch(0);

const cardRunSchema = z.object({
  startedAt: instant,
  finishedAt: instant.nullable().catch(null),
  result: savedText(cardResultMaxLength).nullable().default(null),
  error: savedText(500).nullable().default(null),
  assistantMessageId: savedId,
  checkoutQueued: z.boolean().optional().catch(undefined),
  waitingFor: savedText(cardWaitingMaxLength).nullable().default(null),
});

export const cardAttachmentsMax = attachmentMaxPerMessage;
export const cardAttachmentMaxBytes = attachmentMaxBytes;
export const cardAttachmentMimeMaxLength = 100;

const cardAttachmentSchema = z.object({
  id: z.uuid(),
  token: z.string().regex(/^[0-9a-f]{32}$/),
  name: z.string().min(1).max(attachmentNameMaxLength),
  mime: z.string().min(1).max(cardAttachmentMimeMaxLength),
  size: z.number().int().min(0).max(attachmentMaxBytes),
});

const dependencies = z
  .array(id)
  .max(cardDependenciesMax)
  .refine((list) => new Set(list).size === list.length, 'duplicate dependency');

const recoveredDependencies = entries(id)
  .catch([])
  .transform((ids) => [...new Set(ids)].slice(0, cardDependenciesMax));

export function readCardDependencies(value: unknown) {
  const valid = dependencies.safeParse(value);
  if (valid.success) return { dependsOn: valid.data };
  // Losing a dependency must not start a previously blocked task.
  return { dependsOn: recoveredDependencies.parse(value), dependenciesInvalid: true };
}

const cardSchema = z
  .object({
    id,
    boardId: id,
    title: savedText(cardTitleMaxLength, 'Untitled card'),
    description: z.string().catch('').overwrite(stripHiddenText),
    originalDescription: z.string().overwrite(stripHiddenText).optional().catch(undefined),
    workItemUrl: workItemUrlSchema.nullish().catch(null),
    workItemReview: savedText(800).nullish(),
    workItemSync: workItemSyncSchema.nullish().catch(null),
    column: z.enum(boardColumns).catch('backlog'),
    reason: text(cardReasonMaxLength).optional().catch(undefined),
    priority: z.enum(cardPriorities).catch('normal'),
    tags: entries(cardTag)
      .catch([])
      .transform((tags) =>
        tags.reduce<string[]>((kept, tag) => {
          if (
            kept.length < cardTagsMax &&
            !kept.some((other) => cardTagKey(other) === cardTagKey(tag))
          )
            kept.push(tag);
          return kept;
        }, []),
      ),
    golemId: savedId,
    dependsOn: z.unknown().transform(readCardDependencies),
    dependenciesInvalid: z.boolean().optional().catch(true),
    position: cardCount,
    pullRequests: entries(z.string()).optional().catch(undefined),
    checkedOut: z.boolean().optional().catch(undefined),
    runCount: cardCount,
    lastRun: cardRunSchema.nullable().catch(null),
    archivedAt: instant.nullable().catch(null),
    attachments: entries(cardAttachmentSchema)
      .catch([])
      .transform((files) => files.slice(0, cardAttachmentsMax)),
    createdAt: savedDate,
    updatedAt: savedDate,
  })
  .transform(({ originalDescription, dependsOn, ...rest }) => {
    const card = { ...rest, ...dependsOn };
    return withFullTask(card, originalDescription);
  });

function withFullTask<T extends { description: string }>(
  card: T,
  originalDescription?: string,
): T & { originalDescription?: string } {
  // The bounded field stays readable on older clients. A newer one can
  // open, copy and edit the complete saved task, including its last lines.
  const full =
    card.description.length > cardDescriptionMaxLength ? card.description : originalDescription;
  if (!full || full.length <= cardDescriptionMaxLength) return card;
  const description = boardTextPreview(full, cardDescriptionMaxLength);
  if (full !== card.description && description !== card.description) return card;
  return { ...card, description, originalDescription: full };
}

/** An older app refuses a column it does not know here, so `blockedCount` stands beside them. */
const boardCountsSchema = z.object({
  backlog: cardCount,
  todo: cardCount,
  running: cardCount,
  review: cardCount,
  done: cardCount,
  failed: cardCount,
} satisfies Record<Exclude<BoardColumn, 'blocked'>, z.ZodType<number>>);

const boardSummarySchema = z.object({
  id,
  name: savedText(boardNameMaxLength, 'Untitled board'),
  description: savedText(boardDescriptionMaxLength),
  requirePrMerge: z.boolean().optional().catch(true),
  coderDefaults: boardCoderDefaults.nullish().catch(null),
  azureProjectUrl: azureProjectUrlSchema.nullish().catch(null),
  syncWorkItemStates: z.boolean().optional().catch(false),
  resolutionDefaults: resolutionDefaults.optional().catch(undefined),
  autoRun: z.boolean().catch(false),
  defaultGolemId: savedId,
  scope: z.enum(boardScopes).catch('personal'),
  color: color.nullable().catch(null),
  manualGolemIds: entries(id)
    .catch([])
    .transform((ids) => ids.slice(0, boardGolemsMax)),
  golemIds: entries(id)
    .catch([])
    .transform((ids) => ids.slice(0, projectGolemsMax)),
  channelId: savedId,
  createdAt: savedDate,
  updatedAt: savedDate,
  counts: boardCountsSchema.catch(() => boardCountsSchema.parse({})),
  blockedCount: cardCount,
});

export function isPullRequestRepo(repo: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(repo);
}

const pullRequestReference = /^([^#]*)#([1-9]\d{0,9})$/;

export function parsePullRequest(reference: string): { repo: string; number: string } | null {
  const [, repo = '', number = ''] = pullRequestReference.exec(reference) ?? [];
  return isPullRequestRepo(repo) ? { repo, number } : null;
}

export function qualifiedPullRequest(value: string): string | null {
  const text = value.trim().toLowerCase();
  const url =
    /^https?:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d{0,9})(?:\/(?:files|commits|checks))?\/?(?:[?#]\S*)?$/.exec(
      text,
    );
  const reference = url ? url[1] + '#' + url[2] : text;
  return parsePullRequest(reference) ? reference : null;
}

const qualifiedPull = z.string().transform((value, ctx) => {
  const link = qualifiedPullRequest(value);
  if (link) return link;
  ctx.addIssue({ code: 'custom', message: 'Give a GitHub pull request URL or owner/repo#number.' });
  return z.NEVER;
});

export const newPullRequests = z
  .array(qualifiedPull)
  .min(1)
  .transform((links) => [...new Set(links)]);
export const pullResolutions = z
  .record(z.string().regex(/^#[1-9]\d{0,9}$/), qualifiedPull.nullable())
  .refine((fixes) =>
    Object.entries(fixes).every(([number, link]) => link === null || link.endsWith(number)),
  );
const pullRepairs = z.strictObject({
  updatedAt: instant,
  runCount: nonnegative,
  resolutions: pullResolutions.refine((fixes) => Object.keys(fixes).length > 0),
});

/**
 * A pull request is its repository and its number: the same number is another one elsewhere. A number
 * alone is in the watched repository, unless the references name another one or the card has a checkout.
 * It then stays alone: nothing says which repository it is in.
 */
export function pullRequestLinks(
  references: readonly string[],
  watched = '',
  checkedOut = false,
): string[] {
  const home = watched.toLowerCase();
  const elsewhere =
    checkedOut ||
    references.some((reference) => {
      const pull = parsePullRequest(reference);
      return pull !== null && pull.repo.toLowerCase() !== home;
    });
  return [
    ...new Set(
      references.map((reference) =>
        reference.startsWith('#') && !elsewhere ? home + reference : reference,
      ),
    ),
  ];
}

const boardSchema = boardSummarySchema.extend({
  pullRequestRepo: z.string().refine(isPullRequestRepo).optional().catch(undefined),
  context: savedText(boardContextMaxLength),
  cards: entries(cardSchema),
});

type CodedBoard = Pick<z.infer<typeof boardSummarySchema>, 'coderDefaults'>;

/**
 * What the gateway answers for a board. An older app refuses an option it does not know in
 * `coderDefaults`, and with it the whole list, so `shipCards` stands beside them.
 */
export function boardAnswer<T extends CodedBoard>(board: T): T & { shipCards?: boolean } {
  if (!board.coderDefaults) return board;
  const { ship, ...coderDefaults } = board.coderDefaults;
  return { ...board, coderDefaults, ...(ship ? { shipCards: true } : {}) };
}

const shipCards = z.boolean().optional().catch(undefined);

function readAnswer<T extends CodedBoard & { shipCards?: boolean | undefined }>(answer: T) {
  const { shipCards: ship, ...board } = answer;
  if (!ship || !board.coderDefaults) return board;
  return { ...board, coderDefaults: { ...board.coderDefaults, ship } };
}

const boardSummaryAnswerSchema = boardSummarySchema.extend({ shipCards }).transform(readAnswer);
const boardAnswerSchema = boardSchema
  .extend({ shipCards })
  .transform(readAnswer)
  .transform((board) => ({
    ...board,
    cards: board.cards.filter((card) => card.boardId === board.id),
  }));
const boardListSchema = z.object({ boards: entries(boardSummaryAnswerSchema, boardsMax) });

const archivedCardsSchema = z.object({ cards: entries(cardSchema) });

const cardActivitySchema = z.object({
  id,
  boardId: id,
  boardName: savedText(boardNameMaxLength, 'Untitled board'),
  cardId: id,
  cardTitle: savedText(cardTitleMaxLength, 'Untitled card'),
  kind: z.enum(cardActivityKinds),
  detail: savedText(cardActivityDetailMaxLength).nullable(),
  createdAt: instant,
});

const cardHistorySchema = z.object({
  events: entries(
    cardActivitySchema.extend({ reason: text(cardReasonMaxLength).optional().catch(undefined) }),
    cardHistoryPageSize,
  ),
  before: id.nullable(),
});

const boardActivityListSchema = z.object({
  events: entries(cardActivitySchema, boardActivityMax),
});

const createBoardRequestSchema = z.strictObject({
  name: line(boardNameMaxLength),
  description: text(boardDescriptionMaxLength).optional(),
  context: text(boardContextMaxLength).optional(),
  requirePrMerge: z.boolean().optional(),
  coderDefaults: boardCoderDefaults.nullish(),
  azureProjectUrl: azureProjectUrlSchema.nullish(),
  syncWorkItemStates: z.boolean().optional(),
  resolutionDefaults: resolutionDefaults.optional(),
  autoRun: z.boolean().optional(),
  defaultGolemId: id.nullable().optional(),
  scope: z.enum(boardScopes).optional(),
  color: color.nullable().optional(),
  golemIds: z
    .array(id)
    .max(boardGolemsMax)
    .refine((list) => new Set(list).size === list.length, 'duplicate agent')
    .optional(),
});

const updateBoardRequestSchema = createBoardRequestSchema
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'empty patch');

const createCardRequestSchema = z.strictObject({
  title: line(cardTitleMaxLength),
  description: text(cardDescriptionMaxLength).optional(),
  workItemUrl: workItemUrlSchema.nullish(),
  addPullRequests: newPullRequests.optional(),
  column: z.enum(newCardColumns).optional(),
  reason: text(cardReasonMaxLength).optional(),
  priority: z.enum(cardPriorities).optional(),
  tags: cardTags.optional(),
  golemId: id.nullable().optional(),
  dependsOn: dependencies.optional(),
});

const updateCardRequestSchema = z
  .strictObject({
    title: line(cardTitleMaxLength).optional(),
    description: text(cardDescriptionMaxLength).optional(),
    reason: text(cardReasonMaxLength).optional(),
    workItemUrl: workItemUrlSchema.nullish(),
    workItemChoice: workItemChoiceSchema.optional(),
    addPullRequests: newPullRequests.optional(),
    repairPullRequests: pullRepairs.optional(),
    priority: z.enum(cardPriorities).optional(),
    tags: cardTags.optional(),
    golemId: id.nullable().optional(),
    dependsOn: dependencies.optional(),
    repairDependencies: z.literal(true).optional(),
  })
  .refine(
    (patch) => !patch.repairDependencies || patch.dependsOn !== undefined,
    'Missing replacement dependencies',
  )
  .refine((patch) => Object.keys(patch).length > 0, 'empty patch')
  .refine(
    (patch) => !patch.workItemChoice || patch.workItemUrl === undefined,
    'Choose an existing link or a new child',
  );

const moveCardRequestSchema = z
  .strictObject({
    mergeCheck: z
      .strictObject({
        column: z.enum(['backlog', 'blocked', 'todo', 'review', 'failed']),
        updatedAt: instant,
        runCount: nonnegative,
        pullRequests: z.array(z.string().min(1)).min(1),
        force: z.boolean().optional(),
        merge: z.boolean().optional(),
      })
      .refine((check) => !(check.force && check.merge), 'force or merge, not both')
      .optional(),
    column: z.enum(ownerColumns),
    reason: text(cardReasonMaxLength).optional(),
    position: z.number().int().min(0).max(boardCardsMax),
  })
  .refine((move) => !move.mergeCheck || move.column === 'done');

const runCardRequestSchema = z.strictObject({
  feedback: text(cardFeedbackMaxLength).optional(),
});

const runReadyAnswerSchema = z.object({ started: z.array(id) });

export type CardRun = z.infer<typeof cardRunSchema>;
export type CardAttachment = z.infer<typeof cardAttachmentSchema>;
export type BoardCard = z.infer<typeof cardSchema>;
export type BoardSummary = z.infer<typeof boardSummarySchema>;
export type Board = z.infer<typeof boardSchema>;
export type ArchivedCards = z.infer<typeof archivedCardsSchema>;
export type CardActivity = z.infer<typeof cardActivitySchema>;
export type CardHistory = z.infer<typeof cardHistorySchema>;
export type BoardActivityList = z.infer<typeof boardActivityListSchema>;
export type CreateBoardRequest = z.infer<typeof createBoardRequestSchema>;
export type UpdateBoardRequest = z.infer<typeof updateBoardRequestSchema>;
export type CreateCardRequest = z.infer<typeof createCardRequestSchema>;
export type UpdateCardRequest = z.infer<typeof updateCardRequestSchema>;
export type MoveCardRequest = z.infer<typeof moveCardRequestSchema>;
export type RunCardRequest = z.infer<typeof runCardRequestSchema>;
export type RunReadyAnswer = z.infer<typeof runReadyAnswerSchema>;

export const parseBoard = (value: unknown) => boardAnswerSchema.safeParse(value);
export const parseBoardSummary = (value: unknown) => boardSummaryAnswerSchema.safeParse(value);
export const parseBoardList = (value: unknown) => boardListSchema.safeParse(value);
export const parseCardAttachment = (value: unknown) => cardAttachmentSchema.safeParse(value);
export const parseBoardCard = (value: unknown) => cardSchema.safeParse(value);
export const parseArchivedCards = (value: unknown) => archivedCardsSchema.safeParse(value);
export const parseBoardActivityList = (value: unknown) => boardActivityListSchema.safeParse(value);
export const parseCardHistory = (value: unknown) => cardHistorySchema.safeParse(value);
export const parseCreateBoardRequest = (value: unknown) =>
  createBoardRequestSchema.safeParse(value);
export const parseUpdateBoardRequest = (value: unknown) =>
  updateBoardRequestSchema.safeParse(value);
export const parseCreateCardRequest = (value: unknown) => createCardRequestSchema.safeParse(value);
export const parseUpdateCardRequest = (value: unknown) => updateCardRequestSchema.safeParse(value);
export const parseCardTags = (value: unknown) => cardTags.safeParse(value);
export const parseMoveCardRequest = (value: unknown) => moveCardRequestSchema.safeParse(value);
export const parseRunCardRequest = (value: unknown) => runCardRequestSchema.safeParse(value);
export const parseRunReadyAnswer = (value: unknown) => runReadyAnswerSchema.safeParse(value);

export function cardAttachmentKind(mime: string): 'image' | 'file' {
  return /^image\/(?:png|jpeg|gif|webp|avif)$/.test(mime) ? 'image' : 'file';
}

type CardLink = Pick<BoardCard, 'id' | 'dependsOn'>;

export function dependencyCycle(
  cards: readonly CardLink[],
  cardId: string,
  dependsOn: readonly string[],
): boolean {
  const edges = new Map<string, readonly string[]>(cards.map((card) => [card.id, card.dependsOn]));
  edges.set(cardId, dependsOn);
  const seen = new Set<string>();
  const stack = [...dependsOn];
  while (stack.length > 0) {
    const next = stack.pop();
    if (next === undefined || seen.has(next)) {
      continue;
    }
    if (next === cardId) {
      return true;
    }
    seen.add(next);
    stack.push(...(edges.get(next) ?? []));
  }
  return false;
}

export function openDependencies(
  cards: readonly Pick<BoardCard, 'id' | 'column'>[],
  card: Pick<BoardCard, 'dependsOn'>,
): string[] {
  const columns = new Map(cards.map((entry) => [entry.id, entry.column]));
  return card.dependsOn.filter((dependency) => columns.get(dependency) !== 'done');
}

export function cardWaves(cards: readonly CardLink[]): ReadonlyMap<string, number> {
  const edges = new Map(cards.map((card) => [card.id, card.dependsOn]));
  const waves = new Map<string, number>();
  const visiting = new Set<string>();
  const wave = (cardId: string): number => {
    const known = waves.get(cardId);
    if (known !== undefined) {
      return known;
    }
    if (visiting.has(cardId)) {
      return 0;
    }
    visiting.add(cardId);
    const deps = (edges.get(cardId) ?? []).filter((dependency) => edges.has(dependency));
    const value = deps.length === 0 ? 0 : Math.max(...deps.map(wave)) + 1;
    visiting.delete(cardId);
    waves.set(cardId, value);
    return value;
  };
  for (const card of cards) {
    wave(card.id);
  }
  return waves;
}

export const boardTagsMax = 5;

export function boardTag(name: string): string {
  return `@board/${name}`;
}

export function boardTagName(name: string): string {
  return `board/${name}`;
}

export function taggedBoardNames(text: string, names: readonly string[]): string[] {
  return mentionedNames(text, names.map(boardTagName))
    .slice(0, boardTagsMax)
    .map((name) => name.slice('board/'.length));
}
