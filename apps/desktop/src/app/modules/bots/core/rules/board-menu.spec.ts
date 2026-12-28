import type { BoardCard, SketchSummary } from '@fauve/shared';
import {
  boardChoices,
  cardChoices,
  columnChoices,
  sketchChoices,
} from '@/modules/bots/core/rules/board-menu';

const at = '2026-11-25T10:00:00.000Z';
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

function card(id: string, patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    boardId: 'b',
    title: id,
    description: '',
    column: 'todo',
    priority: 'normal',
    tags: [],
    golemId: builder,
    dependsOn: [],
    position: 0,
    runCount: 0,
    lastRun: null,
    createdAt: at,
    updatedAt: at,
    ...patch,
    archivedAt: patch.archivedAt ?? null,
    attachments: patch.attachments ?? [],
  };
}

function sketch(patch: Partial<SketchSummary> = {}): SketchSummary {
  return {
    id: 's1',
    title: 'Flow',
    boardId: 'b',
    boardName: 'Board',
    cardId: null,
    cardTitle: null,
    screenshotId: 'shot-1',
    mode: 'diagram',
    golemId: builder,
    diagram: 'flowchart LR\n  Notes --> Cards',
    diagramStatus: null,
    diagramError: null,
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

function labels(choices: readonly { readonly label: string }[]): string[] {
  return choices.map((choice) => choice.label);
}

describe('cardChoices', () => {
  it('offers a checked move to Done when a linked card requires a merge', () => {
    const item = card('Schema', { pullRequests: ['#23'], column: 'review' });
    expect(labels(cardChoices([item], item))).toContain('Move to Done');
    expect(labels(cardChoices([item], item, false))).toContain('Approve');
    expect(labels(cardChoices([item], { ...item, column: 'todo' }))).toContain('Move to Done');
  });

  it('offers a ready card Open, Run, its tags, every other column, and Delete', () => {
    const schema = card('Schema');

    expect(labels(cardChoices([schema], schema))).toEqual([
      'Open',
      'Run',
      'Tags…',
      'Move to Backlog',
      'Move to Blocked',
      'Move to Review',
      'Move to Done',
      'Move to Failed',
      'Delete…',
    ]);
  });

  it('names the column a move goes to', () => {
    const schema = card('Schema');

    const move = cardChoices([schema], schema).find((choice) => choice.label === 'Move to Done');

    expect(move?.action).toEqual({ kind: 'move', column: 'done' });
  });

  it('still lets the owner run a blocked card by hand', () => {
    const schema = card('Schema', { column: 'blocked' });

    const offered = labels(cardChoices([schema], schema));

    expect(offered).toContain('Run');
    expect(offered).toContain('Move to To do');
    expect(offered).not.toContain('Move to Blocked');
  });

  it('says Run again for a card that already ran', () => {
    const schema = card('Schema', { column: 'failed', runCount: 2 });

    expect(labels(cardChoices([schema], schema))).toContain('Run again');
  });

  it('offers no run for a card with no golem', () => {
    const schema = card('Schema', { golemId: null });

    expect(labels(cardChoices([schema], schema))).not.toContain('Run');
  });

  it('offers no run for a card that still waits for another', () => {
    const schema = card('Schema', { column: 'review' });
    const auth = card('Auth', { dependsOn: ['Schema'] });

    expect(labels(cardChoices([schema, auth], auth))).not.toContain('Run');
  });

  it('offers a running card only Open and Stop', () => {
    const schema = card('Schema', { column: 'running', runCount: 1 });

    expect(labels(cardChoices([schema], schema))).toEqual(['Open', 'Stop']);
  });

  it('offers a card waiting on the session its golem started Stop waiting', () => {
    const schema = card('Schema', {
      column: 'running',
      runCount: 1,
      lastRun: {
        startedAt: at,
        finishedAt: null,
        result: 'Started /ship.',
        error: null,
        assistantMessageId: null,
        waitingFor: 'the /ship session',
      },
    });

    expect(labels(cardChoices([schema], schema))).toEqual(['Open', 'Stop waiting']);
  });

  it('offers a card under review Approve in place of Run and of the move to Done', () => {
    const schema = card('Schema', { column: 'review', runCount: 1 });

    expect(labels(cardChoices([schema], schema))).toEqual([
      'Open',
      'Approve',
      'Tags…',
      'Move to Backlog',
      'Move to Blocked',
      'Move to To do',
      'Move to Failed',
      'Delete…',
    ]);
  });
});

describe('cardChoices on a done card', () => {
  it('offers Archive before Delete, and only in Done', () => {
    const shipped = card('Shipped', { column: 'done', runCount: 1 });

    expect(labels(cardChoices([shipped], shipped))).toEqual([
      'Open',
      'Run again',
      'Tags…',
      'Move to Backlog',
      'Move to Blocked',
      'Move to To do',
      'Move to Review',
      'Move to Failed',
      'Archive',
      'Delete…',
    ]);
    expect(cardChoices([shipped], shipped).find((c) => c.label === 'Archive')?.action).toEqual({
      kind: 'archive',
    });
    for (const column of ['backlog', 'blocked', 'todo', 'review', 'failed', 'running'] as const) {
      const other = card('Other', { column });
      expect(labels(cardChoices([other], other))).not.toContain('Archive');
    }
  });
});

describe('columnChoices', () => {
  it('offers Archive all on Done while it holds a card', () => {
    const cards = [card('A', { column: 'done' }), card('B', { column: 'done' }), card('C')];

    expect(columnChoices('done', cards)).toEqual([{ label: 'Archive all', action: 'archiveAll' }]);
  });

  it('offers nothing on an empty Done, nor on another column', () => {
    expect(columnChoices('done', [card('C')])).toEqual([]);
    expect(columnChoices('todo', [card('C')])).toEqual([]);
    expect(columnChoices('review', [card('R', { column: 'review' })])).toEqual([]);
  });
});

describe('sketchChoices', () => {
  it('offers the sketch, its chat, its diagram source, and the fold', () => {
    expect(sketchChoices(sketch(), true)).toEqual([
      { label: 'Open sketch', action: 'open' },
      { label: 'Open in chat', action: 'chat' },
      { label: 'Copy diagram source', action: 'copyDiagram' },
      { label: 'Delete sketch…', action: 'delete' },
      { label: 'Hide sketches', action: 'toggleNotes' },
    ]);
  });

  it('offers no chat for a sketch no golem was sent, and no copy with no diagram', () => {
    expect(labels(sketchChoices(sketch({ golemId: null, diagram: '' }), true))).toEqual([
      'Open sketch',
      'Delete sketch…',
      'Hide sketches',
    ]);
  });

  it('offers only the fold beside the sketches, and to show them again once folded', () => {
    expect(labels(sketchChoices(null, true))).toEqual(['Hide sketches']);
    expect(labels(sketchChoices(sketch(), false))).toContain('Show sketches');
  });
});

describe('boardChoices', () => {
  it('offers Open only for a board that is not the open one', () => {
    expect(labels(boardChoices(false, false))).toEqual(['Open', 'Edit board', 'Delete board…']);
    expect(labels(boardChoices(true, false))).toEqual(['Edit board', 'Delete board…']);
  });

  it('offers no delete for a board with a running card', () => {
    expect(labels(boardChoices(false, true))).toEqual(['Open', 'Edit board']);
  });
});
