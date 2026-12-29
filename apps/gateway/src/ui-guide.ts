import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AgentToolKind } from './echo-provider.js';
import { answerRpc, result, turnRoutes, type AttachedTurn } from './browser-mcp.js';
import {
  browserCardInstruction,
  interfaceInstruction,
  mailCardInstruction,
  mailLinkInstruction,
} from './model-context.js';

export const uiServerName = 'fauve-ui';
export const uiGuideToolName = 'ui_guide';
export const uiSkillName = 'fauve-ui';

const uiWhen =
  'places (a map, one url per place), options to compare, numbers the owner may adjust, steps to tick off, a calculation, a chart, a quiz, a phone number (a tel: call link), a flagged email (a mail button), an email to open, a website sign-in, or the owner driving your browser';

export const uiSkillDescription = `Use on your own, without being asked, whenever your reply has ${uiWhen}: how to write the fauve-ui block the Fauve app draws as an interactive interface, and a fauve-app block for anything its components cannot do.`;

export const uiTriggerInstruction = `Add a fauve-ui block on your own, without being asked, whenever your reply has ${uiWhen}; the Fauve app draws it as an interactive interface. Call the ${uiGuideToolName} tool of ${uiServerName} first for its schema (once per chat) and follow it.`;

export const uiGuide = `${interfaceInstruction}\n\n${browserCardInstruction}\n\n${mailCardInstruction}\n\n${mailLinkInstruction}`;

export function uiSkillFile(): string {
  return `---
name: ${uiSkillName}
description: ${uiSkillDescription}
---

${uiGuide}
`;
}

export function writeUiSkill(cwd: string): boolean {
  const dir = path.join(cwd, '.claude', 'skills', uiSkillName);
  const file = path.join(dir, 'SKILL.md');
  const wanted = uiSkillFile();
  try {
    if (readFileSync(file, 'utf8') === wanted) {
      return true;
    }
  } catch {
    // Missing: written below.
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, wanted, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

const tools = [
  {
    name: uiGuideToolName,
    description:
      'The schema of the fauve-ui block (maps, tables, sliders, checklists, charts, quizzes, calculators, the browser card, the mail button) and of the fauve-app block. Call it before writing one.',
    inputSchema: { type: 'object', properties: {} },
  },
] as const;

export const uiToolNames: readonly string[] = tools.map((tool) => tool.name);

type ReadSkill = (name: string) => string | undefined;
const readSkillTool = {
  name: 'read_skill',
  description: 'Load one enabled skill from this agent’s on-demand catalogue by exact name.',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string' } },
    required: ['name'],
    additionalProperties: false,
  },
};
const capabilityTool = {
  ...readSkillTool,
  name: 'load_capability',
  description: 'Read one of the capability guides listed in this turn by exact name.',
};
type Guides = { read?: ReadSkill; capabilities?: ReadonlyMap<string, string> };
export type UiMcp = {
  authorized(botId: string, authorization: string | undefined, turn: string): boolean;
  answer(botId: string, message: unknown, turn?: string): Promise<unknown>;
  attach(
    botId: string,
    turn?: string,
    read?: ReadSkill,
    capabilities?: ReadonlyMap<string, string>,
  ): AttachedTurn;
};

export function createUiMcp(baseUrl: string, secret: Buffer = randomBytes(32)): UiMcp {
  const routes = turnRoutes<Guides>(uiServerName, 'ui-mcp', baseUrl, secret);
  return {
    attach: (botId, turn, read, capabilities) => routes.attach(botId, { read, capabilities }, turn),
    authorized: routes.authorized,
    answer: (botId, message, turn) => {
      const { read, capabilities } = routes.asker(botId, turn ?? '') ?? {};
      return answerRpc(
        uiServerName,
        [...tools, ...(read ? [readSkillTool] : []), ...(capabilities ? [capabilityTool] : [])],
        message,
        async (params) => {
          const name =
            typeof params === 'object' && params !== null ? Reflect.get(params, 'name') : '';
          if (
            ((read && name === 'read_skill') || (capabilities && name === 'load_capability')) &&
            typeof params === 'object' &&
            params !== null
          ) {
            const args = Reflect.get(params, 'arguments');
            const key =
              typeof args === 'object' && args !== null ? Reflect.get(args, 'name') : null;
            if (name === 'load_capability') {
              const guide = typeof key === 'string' ? capabilities?.get(key) : undefined;
              return guide === undefined ? result('Capability unavailable', true) : result(guide);
            }
            const body = typeof key === 'string' ? read?.(key) : undefined;
            return body === undefined ? result('Skill unavailable', true) : result(body);
          }
          return name === uiGuideToolName ? result(uiGuide) : result('Unknown tool', true);
        },
        { maxOutputChars: null },
      );
    },
  };
}

function isEmptyArguments(input: unknown): boolean {
  return (
    input === undefined ||
    input === null ||
    (typeof input === 'object' && !Array.isArray(input) && Object.keys(input).length === 0)
  );
}

export function uiGuideCall(
  kind: AgentToolKind,
  tool: Record<string, unknown>,
  seen: readonly unknown[] = [],
): { readonly server: string; readonly tool: string } | null {
  if (kind !== 'other' || !isEmptyArguments(tool['rawInput']) || !seen.every(isEmptyArguments)) {
    return null;
  }
  const title = tool['title'];
  const titled =
    title === `mcp__${uiServerName}__${uiGuideToolName}` ||
    title === `${uiServerName}_${uiGuideToolName}`;
  const meta =
    typeof tool['_meta'] === 'object' && tool['_meta'] !== null
      ? Reflect.get(tool['_meta'], 'gemini-cli')
      : undefined;
  const mcp = typeof meta === 'object' && meta !== null ? Reflect.get(meta, 'mcp') : undefined;
  const gemini =
    typeof mcp === 'object' &&
    mcp !== null &&
    Reflect.get(mcp, 'server_name') === uiServerName &&
    Reflect.get(mcp, 'tool_name') === uiGuideToolName;
  return titled || gemini ? { server: uiServerName, tool: uiGuideToolName } : null;
}
