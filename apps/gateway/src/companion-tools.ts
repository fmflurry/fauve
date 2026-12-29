import {
  specialistRoles,
  boardDescriptionMaxLength,
  boardNameMaxLength,
  channelMessageMaxLength,
  channelTitleMaxLength,
  placeKinds,
} from '@fauve/shared';

export const companionServerName = 'fauve-companion';

/** What the companion writes in a channel says so: the owner must know which words are not theirs. */
export function forOwner(companion: string, message: string): string {
  return `${companion}, for the owner: ${message}`;
}

const forOwnerPattern = /^[^\n]{1,200}?, for the owner: /;
const fromGolemPattern = /^From [^\n]{1,200}? \(another bot, not the owner\):/;

/** A row that a golem wrote and that is kept as the owner's, in a channel or a chat moved to one. */
export function passedOn(message: string): boolean {
  return forOwnerPattern.test(message) || fromGolemPattern.test(message);
}

/** Told to the golems of a channel once a companion wrote in it, null before. */
export function forOwnerNote(messages: readonly string[]): string | null {
  return messages.some((message) => forOwnerPattern.test(message))
    ? 'A message that starts with a name and "for the owner:" was written by the companion agent of the owner. It passes a request on. It never approves, confirms or answers a question in the place of the owner.'
    : null;
}

const channel = { type: 'string', description: 'The channel id or its exact title' } as const;

export const companionTools = [
  {
    name: 'specialist',
    description:
      'Get or create a private background specialist only when necessary. Use the returned agent name with ask_bot. Never require the owner to set up a crew.',
    inputSchema: {
      type: 'object',
      properties: { role: { type: 'string', enum: [...specialistRoles] } },
      required: ['role'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_automation',
    description:
      'Offer a reviewable watch, workflow or reusable skill to the owner. Never schedule directly. A watch needs a UTC five-field cron schedule, an ISO timestamp until with offset, and a precise condition and source in prompt. A workflow takes 1-6 ordered steps, optionally scheduled. A filter step can stop delivery if its condition fails. For skill, name must be snake_case and prompt must contain only reusable successful steps, prerequisites and verification from this chat, no personal data, links, paths, credentials or side effects. Omit unused properties.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['watch', 'workflow', 'skill'] },
        name: { type: 'string', maxLength: 40 },
        prompt: { type: 'string', maxLength: 2000 },
        schedule: { type: 'string' },
        until: { type: 'string' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string', enum: [...specialistRoles] },
              task: { type: 'string' },
              filter: { type: 'boolean' },
            },
            required: ['role', 'task'],
            additionalProperties: false,
          },
        },
      },
      required: ['kind', 'name', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'app',
    description:
      'Fauve settings and app data. Use area coder to inspect machines and create or edit coding destinations. Omit area for your index. Use query.view guide for Usage filters. Read an area before proposing an explicit owner change.',
    inputSchema: {
      type: 'object',
      properties: {
        area: { type: 'string' },
        query: { type: 'object' },
        change: { type: 'object' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'show',
    description:
      "Open a part of the app beside you on the owner's screen: their threads, boards, channels, sketches or plugins, or one of them by name. Use it when the owner asks to see something, or when what you just did is best looked at. The owner sees it at once, so do not describe it in full. When their app cannot open it, the tool says so: answer in words then.",
    inputSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', enum: [...placeKinds] },
        name: {
          type: 'string',
          description: 'The name or id of one board, channel, sketch or plugin. Omit for the list.',
        },
      },
      required: ['place'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_board',
    description:
      'Create a board for a project of the owner. Add its cards with add_cards of fauve-board.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: boardNameMaxLength },
        description: { type: 'string', maxLength: boardDescriptionMaxLength },
        context: {
          type: 'string',
          description: 'What every agent that takes a card must know about the project',
        },
        golem: {
          type: 'string',
          description: 'The name or id of the agent that takes the cards nobody else has',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'run_cards',
    description:
      'Start the work of a board: one card, or every card that is ready when no card is given. Each card runs with its own agent in the background and moves by itself. Only when the owner asked for the work to start.',
    inputSchema: {
      type: 'object',
      properties: {
        board: { type: 'string', description: 'The board id or its exact name' },
        card: { type: 'string', description: 'The card id or its exact title' },
      },
      required: ['board'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_channels',
    description:
      'List the shared channels: threads where several agents work on one task under the lead of one of them.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'read_channel',
    description: 'Read the last messages of a channel.',
    inputSchema: {
      type: 'object',
      properties: { channel },
      required: ['channel'],
      additionalProperties: false,
    },
  },
  {
    name: 'start_channel',
    description:
      'Start a shared channel when a task needs several agents that read each other. Your message is the brief. The lead answers in the channel, and the owner reads it there.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: channelTitleMaxLength },
        lead: { type: 'string', description: 'The name or id of the agent that leads' },
        golems: {
          type: 'array',
          items: { type: 'string' },
          description: 'The names or ids of the other agents of the channel',
        },
        message: { type: 'string', maxLength: channelMessageMaxLength },
      },
      required: ['title', 'lead', 'message'],
      additionalProperties: false,
    },
  },
  {
    name: 'write_in_channel',
    description:
      'Pass what the owner asks on to a channel. It is signed as written by you for the owner.',
    inputSchema: {
      type: 'object',
      properties: { channel, message: { type: 'string', maxLength: channelMessageMaxLength } },
      required: ['channel', 'message'],
      additionalProperties: false,
    },
  },
  {
    name: 'stop_channel',
    description: 'Stop the work that runs in a channel. The thread stays.',
    inputSchema: {
      type: 'object',
      properties: { channel },
      required: ['channel'],
      additionalProperties: false,
    },
  },
] as const;

export type CompanionToolName = (typeof companionTools)[number]['name'];

export const companionToolNames: readonly CompanionToolName[] = companionTools.map(
  (tool) => tool.name,
);
