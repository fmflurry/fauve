import type { PushTarget } from '@fauve/shared';
import { quietReply, runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import { wakePrompt, type Wake } from './background-jobs.js';
import type { TurnInfo } from './bot-turns.js';
import { printable } from './printable.js';

export const wakeLabel = 'Background work ended';

export async function runWake(deps: ChatTurnDeps, botId: string, wake: Wake): Promise<void> {
  await runNoteTurn(deps, botId, {
    content: wakePrompt(wake),
    kind: 'resume',
    label: wakeLabel,
    routine: wake.routine,
    what: 'resume',
  });
}

export type NoteTurn = {
  readonly content: string;
  readonly kind: TurnInfo['kind'];
  readonly label: string;
  readonly routine: string | null;
  readonly what: string;
  readonly news?: { readonly target: PushTarget | undefined };
};

/** Answers false when the turn broke, so nobody read the note. */
export async function runNoteTurn(
  deps: ChatTurnDeps,
  botId: string,
  note: NoteTurn,
): Promise<boolean> {
  if (deps.store.getBot(botId) === null) {
    return false;
  }
  const stop = new AbortController();
  const leave =
    deps.trackTurn?.(botId, stop, { kind: note.kind, label: note.label }) ?? (() => undefined);
  let userId: string | null = null;
  let assistantId: string | null = null;
  let assistant = '';
  let asked = true;
  let failed: string | null = null;
  try {
    for await (const event of runChatTurn(deps, {
      botId,
      content: note.content,
      requestId: deps.ids(),
      quiet: true,
      wake: true,
      ...(note.news === undefined ? {} : { news: true as const }),
      ...(note.routine === null ? {} : { routine: true, routineName: note.routine }),
      usage: { task: note.label },
      signal: stop.signal,
    })) {
      if (event.type === 'chat.ack') {
        userId = event.userMessage.id;
      } else if (event.type === 'chat.done') {
        assistantId = event.assistantMessage.id;
        assistant = event.assistantMessage.content;
        asked = event.notify ?? true;
      } else if (event.type === 'chat.error') {
        failed = event.message;
      }
    }
  } finally {
    leave();
    if (userId !== null) {
      deps.store.deleteMessage(userId);
    }
  }
  if (deps.store.getBot(botId) === null) {
    return false;
  }
  if (failed !== null) {
    deps.log?.(`turn: bot=${botId} ${note.what} turn failed: ${printable(failed)}`);
    return false;
  }
  if (assistantId === null) {
    return false;
  }
  const said = assistant.trim();
  if (said.length === 0 || said.endsWith(quietReply)) {
    deps.store.deleteMessage(assistantId);
    return true;
  }
  const name = deps.store.getBot(botId)?.name ?? 'Agent';
  deps.notify?.({
    title: name,
    body: assistant,
    botId,
    event: { kind: 'reply', asked },
    ...(note.news?.target === undefined ? {} : { target: note.news.target }),
  });
  return true;
}
