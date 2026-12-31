import { randomBytes } from 'node:crypto';
import {
  cardDescriptionMaxLength,
  cardTitleMaxLength,
  cardPriorities,
  parseCardTags,
  workItemUrlSchema,
  workItemUrlMaxLength,
  type BoardCard,
} from '@fauve/shared';
import { answerRpc, result, turnRoutes, type AttachedTurn } from './browser-mcp.js';
import { badTags, callCardTool, cardTools, tagsInput } from './board-card-tools.js';
import type { CardChecks } from './board-prs.js';
import type { NewCard } from './board-store.js';
import { printable } from './printable.js';
import type { BotStore } from './store.js';

export const boardServerName = 'fauve-board';

type AskedCard = {
  readonly title: string;
  readonly description: string;
  readonly priority: (typeof cardPriorities)[number];
  readonly column: 'backlog' | 'todo';
};

export const boardCardsPerCallMax = 20;

const creationTools = [
  {
    name: 'list_boards',
    description:
      "List the owner's Fauve boards: each id, name, description, and how many cards sit in each column.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'add_cards',
    description:
      "Add action cards to one of the owner's Fauve boards. Give the board id from list_boards, and each card's title and what to do. The owner reads them on the board.",
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'The board id from list_boards' },
        cards: {
          type: 'array',
          maxItems: boardCardsPerCallMax,
          items: {
            type: 'object',
            properties: {
              title: {
                type: 'string',
                description: 'A short imperative title',
                maxLength: cardTitleMaxLength,
              },
              description: {
                type: 'string',
                description: 'What the owner wrote or drew, and what to do',
                maxLength: cardDescriptionMaxLength,
              },
              workItemUrl: {
                type: 'string',
                maxLength: workItemUrlMaxLength,
                description:
                  'Include the exact work item URL whenever known, including any Azure DevOps item type. Never use a parent as the item. On doubt or below 80% confidence, omit the URL and ask the owner to decide.',
              },
              priority: { type: 'string', enum: [...cardPriorities] },
              column: {
                type: 'string',
                enum: ['backlog', 'todo'],
                description: 'todo starts it in the ready column',
              },
              tags: tagsInput,
              golem: {
                type: 'string',
                description:
                  "The name or id of the agent that should run it; left out, unknown or shared with a member, the board's default agent takes it",
              },
            },
            required: ['title'],
          },
        },
      },
      required: ['boardId', 'cards'],
    },
  },
] as const;

const tools = [...creationTools, ...cardTools];
export const boardToolNames: readonly string[] = tools.map((tool) => tool.name);

export type BoardMcp = {
  authorized(botId: string, authorization: string | undefined, turn: string): boolean;
  answer(botId: string, message: unknown, turn?: string): Promise<unknown>;
  attach(botId: string, turn?: string): AttachedTurn;
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function clip(value: string, max: number): string {
  const trimmed = printable(value).trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function askedCard(value: unknown): AskedCard | null {
  const raw = record(value);
  const title = typeof raw['title'] === 'string' ? clip(raw['title'], cardTitleMaxLength) : '';
  if (title.length === 0) {
    return null;
  }
  const description =
    typeof raw['description'] === 'string' ? printable(raw['description']).trim() : '';
  const priority = cardPriorities.find((entry) => entry === raw['priority']) ?? 'normal';
  const column = raw['column'] === 'todo' ? 'todo' : 'backlog';
  return { title, description, priority, column };
}

function golemIdOf(store: BotStore, name: unknown): { golemId?: string; unused?: string } {
  if (typeof name !== 'string' || name.trim().length === 0) {
    return {};
  }
  const wanted = name.trim().toLowerCase();
  const bots = store.listBots();
  const found = bots.find((bot) => bot.id === name.trim() || bot.name.toLowerCase() === wanted);
  if (found === undefined) {
    return { unused: `no agent is named "${name.trim()}"` };
  }
  if (store.golemShared(found.id)) {
    return { unused: `${found.name} is shared with a member` };
  }
  return { golemId: found.id };
}

function boardLine(store: BotStore, boardId: string): string {
  const board = store.getBoard(boardId);
  if (board === null) {
    return `No board has the id ${boardId}.`;
  }
  const columns = board.cards.reduce<Record<string, number>>((counts, card) => {
    counts[card.column] = (counts[card.column] ?? 0) + 1;
    return counts;
  }, {});
  const summary = Object.entries(columns)
    .map(([column, count]) => `${count} ${column}`)
    .join(', ');
  return `Board "${board.name}" (${board.id}): ${summary.length > 0 ? summary : 'no cards yet'}.`;
}

function listBoards(store: BotStore): string {
  const boards = store.listBoards();
  if (boards.length === 0) {
    return 'The owner has no board yet.';
  }
  return boards
    .map((board) => {
      const counts = Object.entries({ ...board.counts, blocked: board.blockedCount })
        .filter(([, count]) => count > 0)
        .map(([column, count]) => `${count} ${column}`)
        .join(', ');
      const description = board.description.trim();
      return `- ${board.name} (id ${board.id})${description.length > 0 ? `: ${description}` : ''}${
        counts.length > 0 ? ` — ${counts}` : ''
      }`;
    })
    .join('\n');
}

function addCards(
  store: BotStore,
  ids: () => string,
  now: () => Date,
  params: unknown,
): { text: string; isError: boolean } {
  const args = record(params);
  const boardId = typeof args['boardId'] === 'string' ? args['boardId'].trim() : '';
  const raw = Array.isArray(args['cards']) ? args['cards'] : [];
  if (boardId.length === 0 || store.getBoard(boardId) === null) {
    return { text: `No board has the id ${boardId}; use list_boards for the ids.`, isError: true };
  }
  if (raw.length === 0) {
    return { text: 'Give at least one card.', isError: true };
  }
  if (raw.length > boardCardsPerCallMax) {
    return {
      text: `At most ${boardCardsPerCallMax} cards fit in one call; ${raw.length} were asked.`,
      isError: true,
    };
  }
  const added: BoardCard[] = [];
  const refused: string[] = [];
  const fallbacks: string[] = [];
  for (const entry of raw) {
    const card = askedCard(entry);
    if (card === null) {
      refused.push('one card had no title');
      continue;
    }
    if (card.description.length > cardDescriptionMaxLength) {
      refused.push(
        `Shorten the task for "${card.title}" to ${cardDescriptionMaxLength} characters`,
      );
      continue;
    }
    const link = workItemUrlSchema.optional().safeParse(record(entry)['workItemUrl']);
    if (!link.success) {
      refused.push(`Invalid work item URL for "${card.title}"`);
      continue;
    }
    const tags = parseCardTags(record(entry)['tags'] ?? []);
    if (!tags.success) {
      refused.push(`the tags of "${card.title}" are invalid. ${badTags}`);
      continue;
    }
    const { golemId, unused } = golemIdOf(store, record(entry)['golem']);
    const created = store.createCard(
      boardId,
      {
        ...card,
        workItemUrl: link.data,
        tags: tags.data,
        id: ids(),
        ...(golemId === undefined ? {} : { golemId }),
        dependsOn: [],
      } satisfies NewCard,
      now().toISOString(),
    );
    if (typeof created === 'object' && created !== null) {
      added.push(created);
      if (unused !== undefined) {
        fallbacks.push(
          `"${card.title}": ${unused}, so it went to the board's default agent, if any`,
        );
      }
    } else if (typeof created === 'string') {
      refused.push(`"${card.title}" was refused (${created})`);
    } else {
      refused.push(`"${card.title}" did not land`);
    }
  }
  const lines = [
    `${added.length} card${added.length === 1 ? '' : 's'} added to ${boardLine(store, boardId)}`,
    ...added.map((card) => `- ${card.title}${card.column === 'todo' ? ' (To do)' : ''}`),
  ];
  lines.push(...fallbacks.map((line) => `Note: ${line}.`));
  if (refused.length > 0) {
    lines.push(...refused.map((line) => `Not added: ${line}.`));
  }
  return { text: lines.join('\n'), isError: added.length === 0 };
}

export function createBoardMcp(
  store: BotStore,
  baseUrl: string,
  ids: () => string,
  now: () => Date,
  secret: Buffer = randomBytes(32),
  checks: CardChecks = {},
): BoardMcp {
  const routes = turnRoutes<{ manage: boolean }>(boardServerName, 'board-mcp', baseUrl, secret);
  const canManage = (botId: string) => store.getBot(botId)?.capabilities.includes('board') === true;
  function toolsFor(botId: string, turn: string) {
    const grant = routes.asker(botId, turn);
    if (!grant || store.golemShared(botId)) return [];
    if (!grant.manage) return creationTools;
    return canManage(botId) ? tools : [];
  }
  return {
    attach: (botId, turn) => routes.attach(botId, { manage: canManage(botId) }, turn),
    authorized: routes.authorized,
    answer: (botId, message, turn = '') => {
      const available = toolsFor(botId, turn);
      return answerRpc(boardServerName, available, message, async (params) => {
        const request = record(params);
        const name = request['name'];
        if (!available.some((tool) => tool.name === name))
          return result('Unknown or unavailable board tool.', true);
        if (name === 'list_boards') return result(listBoards(store));
        const args = record(request['arguments']);
        if (name === 'add_cards') {
          const outcome = addCards(store, ids, now, args);
          return result(outcome.text, outcome.isError);
        }
        return callCardTool(store, name, args, now, checks, () => toolsFor(botId, turn) === tools);
      });
    },
  };
}
