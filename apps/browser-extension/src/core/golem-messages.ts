import {
  parseGolemTabAnswer,
  parseGolemTabCommand,
  type GolemTabAnswer,
  type GolemTabCommand,
  type GolemTabEvent,
} from '@fauve/shared';

export const golemRunMessage = 'fauve-golem-run';

export type GolemRunOrder = {
  readonly botId: string;
  readonly botName: string;
  readonly command: GolemTabCommand;
};

export function golemRunRequest(event: GolemTabEvent) {
  return {
    kind: golemRunMessage,
    botId: event.botId,
    botName: event.botName,
    command: event.command,
  } as const;
}

export function readGolemRunRequest(value: unknown): GolemRunOrder | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    Reflect.get(value, 'kind') !== golemRunMessage
  ) {
    return null;
  }
  const botId: unknown = Reflect.get(value, 'botId');
  const botName: unknown = Reflect.get(value, 'botName');
  const parsed = parseGolemTabCommand(Reflect.get(value, 'command'));
  if (
    typeof botId !== 'string' ||
    botId.length === 0 ||
    typeof botName !== 'string' ||
    !parsed.success
  ) {
    return null;
  }
  return { botId, botName, command: parsed.data };
}

export function readGolemRunAnswer(value: unknown): GolemTabAnswer {
  const parsed = parseGolemTabAnswer(value);
  return parsed.success
    ? parsed.data
    : { ok: false, code: 'failed', error: 'The extension could not run the agent’s step.' };
}
