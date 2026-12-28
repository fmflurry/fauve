import {
  boardContextMaxLength,
  firstMermaidBlock,
  messageMaxLength,
  type Board,
  type SketchMode,
} from '@fauve/shared';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';

const closing =
  'Then end with a short report of what you did, what you added, and anything left for the owner.';

export type SketchPlace = {
  readonly title: string;
  readonly board: Board | null;
  readonly cardTitle: string | null;
};

export function sketchPrompt(place: SketchPlace, mode: SketchMode, note: string | null): string {
  const { board } = place;
  const where =
    board === null
      ? ''
      : ` It is on board "${board.name}" (id ${board.id})${place.cardTitle === null ? '' : `, card "${place.cardTitle}"`}.`;
  const title = `The owner drew this page by hand in Fauve, on a tablet with a pen, and sent it to you. It is the sketch "${place.title}".${where} The picture is attached to this message.`;
  const noteLine =
    note === null || note.trim().length === 0 ? '' : `The owner adds: ${note.trim()}`;
  const read =
    'Read the handwriting and the shapes as they are. If a word is unreadable, leave it out rather than guess.';
  const work =
    mode === 'cards'
      ? [
          'Turn the ideas the owner wrote into action cards on that board: call the fauve-board tool add_cards with that board id, one card per idea, a short imperative title, and a description that keeps the owner’s own words. Do not invent work the owner did not write, and do not add a card for a drawing that is only a diagram.',
          'Then reply with the cards you added in one line each, and a brief statechart of how they flow in one ```mermaid stateDiagram-v2 block (a few states, the arrows between them).',
        ].join('\n')
      : [
          'Redraw the schema cleanly: reply with one ```mermaid block that keeps its boxes and arrows, as a flowchart or a stateDiagram-v2, whichever fits. Name each box in the owner’s words, and keep it small enough to read at a glance.',
          'Do not add cards to a board in this mode. After the diagram, list what each box and arrow means in one short line each.',
        ].join('\n');
  const context = board?.context.trim() ?? '';
  const contextLabel = 'Project context:\n';
  const head = [title, read, work, noteLine].filter((part) => part.length > 0).join('\n\n');
  const room = messageMaxLength - head.length - closing.length - contextLabel.length - 4;
  const contextPart =
    context.length === 0 || room < 200
      ? ''
      : `${contextLabel}${context.length <= room ? context : `${context.slice(0, Math.min(room, boardContextMaxLength) - 1)}…`}`;
  return [head, contextPart, closing].filter((part) => part.length > 0).join('\n\n');
}

export type SketchTurn = {
  readonly content: string;
  readonly screenshotId: string;
  readonly requestId: string;
};

export type SentSketch = {
  readonly sketchId: string;
  readonly title: string;
  readonly mode: SketchMode;
};

export async function runSketch(
  deps: ChatTurnDeps,
  golemId: string,
  turn: SketchTurn,
  sent: SentSketch,
): Promise<void> {
  const stop = new AbortController();
  const leave =
    deps.trackTurn?.(golemId, stop, {
      kind: 'other',
      label: `Sketch: ${sent.title}: ${sent.mode}`,
    }) ?? (() => undefined);
  let reply: string | null = null;
  let failed = false;
  try {
    for await (const event of runChatTurn(
      { ...deps, unattended: true },
      {
        botId: golemId,
        content: turn.content,
        ...(sent.mode === 'cards' ? { grant: ['board'] as const } : {}),
        screenshotId: turn.screenshotId,
        requestId: turn.requestId,
        usage: { trigger: 'sketch', task: `Sketch: ${sent.title}` },
        signal: stop.signal,
      },
    )) {
      if (event.type === 'chat.done') {
        reply = event.assistantMessage.content;
      } else if (event.type === 'chat.error') {
        failed = true;
      }
    }
  } catch (error) {
    failed = true;
    const reason = error instanceof Error ? error.message : 'unknown error';
    deps.log?.(`sketch for bot=${golemId}: ${reason}`);
  } finally {
    leave();
  }
  if (failed || reply === null) {
    return;
  }
  try {
    deps.store.recordSketchAnswer(
      sent.sketchId,
      { mode: sent.mode, golemId, diagram: firstMermaidBlock(reply) ?? '' },
      deps.clock().toISOString(),
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    deps.log?.(`sketch answer for sketch=${sent.sketchId}: ${reason}`);
  }
}

export function launchSketch(
  deps: ChatTurnDeps,
  golemId: string,
  turn: SketchTurn,
  sent: SentSketch,
): void {
  void runSketch(deps, golemId, turn, sent);
}
