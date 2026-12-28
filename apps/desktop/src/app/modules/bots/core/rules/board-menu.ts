import { translate } from '@/core/i18n';
import {
  openDependencies,
  ownerColumns,
  type BoardCard,
  type BoardColumn,
  type SketchSummary,
} from '@fauve/shared';
import { awaitingMerge, columnLabels } from '@/modules/bots/core/rules/board-view';

export type OwnerColumn = (typeof ownerColumns)[number];

export type CardAction =
  | { readonly kind: 'open' | 'run' | 'stop' | 'approve' | 'tags' | 'archive' | 'delete' }
  | { readonly kind: 'move'; readonly column: OwnerColumn };

export type SketchAction = 'open' | 'chat' | 'copyDiagram' | 'delete' | 'toggleNotes';

export type BoardAction = 'open' | 'edit' | 'delete';

export type ColumnAction = 'archiveAll';

export type MenuChoice<Action> = { readonly label: string; readonly action: Action };

export function cardChoices(
  cards: readonly BoardCard[],
  card: BoardCard,
  requirePrMerge = true,
): MenuChoice<CardAction>[] {
  const open: MenuChoice<CardAction> = {
    label: translate('Open|action'),
    action: { kind: 'open' },
  };
  if (card.column === 'running') {
    const label = card.lastRun?.waitingFor ? translate('Stop waiting') : translate('Stop');
    return [open, { label, action: { kind: 'stop' } }];
  }
  const reviewed = card.column === 'review';
  const pending = awaitingMerge(card, requirePrMerge);
  const runnable = card.golemId !== null && openDependencies(cards, card).length === 0;
  const moves = ownerColumns
    .filter((column) => column !== card.column)
    .filter((column) => !(reviewed && !pending && column === 'done'))
    .map((column): MenuChoice<CardAction> => ({
      label: translate('Move to {0}', columnLabels[column]),
      action: { kind: 'move', column },
    }));
  return [
    open,
    ...(reviewed && !pending
      ? [{ label: translate('Approve'), action: { kind: 'approve' } } as const]
      : []),
    ...(!reviewed && runnable
      ? [
          {
            label: card.runCount === 0 ? translate('Run') : translate('Run again'),
            action: { kind: 'run' },
          } as const,
        ]
      : []),
    { label: translate('Tags…'), action: { kind: 'tags' } },
    ...moves,
    ...(card.column === 'done'
      ? [{ label: translate('Archive|action'), action: { kind: 'archive' } } as const]
      : []),
    { label: translate('Delete…'), action: { kind: 'delete' } },
  ];
}

export function columnChoices(
  column: BoardColumn,
  cards: readonly BoardCard[],
): MenuChoice<ColumnAction>[] {
  const held = cards.some((card) => card.column === column);
  return column === 'done' && held
    ? [{ label: translate('Archive all'), action: 'archiveAll' }]
    : [];
}

export function sketchChoices(
  sketch: SketchSummary | null,
  notesOpen: boolean,
): MenuChoice<SketchAction>[] {
  return [
    ...(sketch === null ? [] : [{ label: translate('Open sketch'), action: 'open' } as const]),
    ...(sketch === null || sketch.golemId === null
      ? []
      : [{ label: translate('Open in chat'), action: 'chat' } as const]),
    ...(sketch === null || sketch.diagram.length === 0
      ? []
      : [{ label: translate('Copy diagram source'), action: 'copyDiagram' } as const]),
    ...(sketch === null ? [] : [{ label: translate('Delete sketch…'), action: 'delete' } as const]),
    {
      label: notesOpen ? translate('Hide sketches') : translate('Show sketches'),
      action: 'toggleNotes',
    },
  ];
}

export function boardChoices(isOpen: boolean, hasRunningCard: boolean): MenuChoice<BoardAction>[] {
  return [
    ...(isOpen ? [] : [{ label: translate('Open|action'), action: 'open' } as const]),
    { label: translate('Edit board'), action: 'edit' },
    ...(hasRunningCard ? [] : [{ label: translate('Delete board…'), action: 'delete' } as const]),
  ];
}
