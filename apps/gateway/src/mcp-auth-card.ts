import { cardDescriptionMaxLength, cardTitleMaxLength, type McpRemoteServer } from '@fauve/shared';
import type { McpOAuth } from './mcp-oauth.js';
import { printable } from './printable.js';
import type { BotStore } from './store.js';

const probeCacheMs = 10 * 60_000;
const openColumns = new Set(['backlog', 'blocked', 'todo', 'running', 'review']);

export type McpAuthCardDeps = {
  readonly store: BotStore;
  readonly oauth: Pick<McpOAuth, 'requiresAuth'>;
  readonly ids: () => string;
  readonly clock: () => Date;
  readonly log?: (line: string) => void;
};

export type McpAuthCards = {
  missing(
    botId: string,
    servers: readonly McpRemoteServer[],
    stillMissing?: (server: McpRemoteServer) => boolean,
  ): Promise<void>;
  refused(botId: string, server: McpRemoteServer): Promise<void>;
};

const titleOf = (name: string): string => `Reconnect the MCP server ${name}`;

function descriptionOf(botName: string, server: McpRemoteServer): string {
  return [
    `The MCP server ${server.name} (${server.url}), used by the golem ${botName}, asks for a sign-in: its tools fail until it is connected again.`,
    `Reconnect it in Golem settings › MCP, server ${server.name} of the golem ${botName}.`,
  ].join('\n');
}

function clip(value: string, max: number): string {
  const trimmed = printable(value).trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

export function createMcpAuthCards(deps: McpAuthCardDeps): McpAuthCards {
  const probes = new Map<string, { url: string; needs: Promise<boolean>; at: number }>();

  const addCard = async (botId: string, server: McpRemoteServer): Promise<void> => {
    const board = deps.store.getBoard(deps.store.listBoards()[0]?.id ?? '');
    if (board === null) {
      deps.log?.('mcp auth card: no board to put a reconnect card on');
      return;
    }
    const botName = deps.store.listBots().find((entry) => entry.id === botId)?.name ?? botId;
    const title = clip(titleOf(server.name), cardTitleMaxLength);
    const alreadyOpen = board.cards.some(
      (card) => card.archivedAt === null && card.title === title && openColumns.has(card.column),
    );
    if (alreadyOpen) {
      return;
    }
    const created = deps.store.createCard(
      board.id,
      {
        id: deps.ids(),
        title,
        workItemUrl: null,
        description: clip(descriptionOf(botName, server), cardDescriptionMaxLength),
        column: 'todo',
        priority: 'high',
        golemId: null,
        dependsOn: [],
      },
      deps.clock().toISOString(),
    );
    if (typeof created === 'object' && created !== null) {
      deps.log?.(`mcp auth card: "${created.title}" added to board "${board.name}"`);
    } else {
      deps.log?.(`mcp auth card: card for ${server.name} did not land (${String(created)})`);
    }
  };

  return {
    async missing(botId, servers, stillMissing) {
      await Promise.all(
        servers.map(async (server) => {
          const key = `${botId}\n${server.name}`;
          const now = deps.clock().getTime();
          let probe = probes.get(key);
          if (!probe || probe.url !== server.url || now - probe.at >= probeCacheMs) {
            probe = {
              url: server.url,
              at: now,
              needs: deps.oauth.requiresAuth(server).catch(() => false),
            };
            probes.set(key, probe);
          }
          if (
            (await probe.needs) &&
            probes.get(key) === probe &&
            stillMissing?.(server) !== false
          ) {
            await addCard(botId, server);
          }
        }),
      );
    },
    async refused(botId, server) {
      await addCard(botId, server);
    },
  };
}
