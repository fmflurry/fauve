import {
  checkingWorkItem,
  workItemChoiceSchema,
  doctorGolemId,
  azureProjectUrlSchema,
  type Board,
  type BoardCard,
} from '@fauve/shared';
import type { BoardStore } from './board-store.js';
import type { Notify } from './push.js';

export type WorkItem = {
  id: number;
  type: string;
  title: string;
  parent: number | null;
  area: string;
};
export type WorkItemSource = {
  list(project: string, board: string, title: string, parent?: number): Promise<WorkItem[]>;
  create(project: string, title: string, type: string, parent: WorkItem): Promise<number>;
};
export type AssessItem = (board: Board, card: BoardCard, items: WorkItem[]) => Promise<unknown>;

const levels = [
  ['Initiative'],
  ['Epic'],
  ['Feature', 'Enabler'],
  ['User Story', 'Enabler Story'],
  ['Task'],
];
const level = (type: string) => levels.findIndex((types) => types.includes(type));
const question = 'Which existing work item or parent and type should this card use?';
const interrupted =
  'Creation was interrupted. Check Azure DevOps for a possible duplicate. Which item should be linked?';

function decision(raw: unknown, items: WorkItem[], card: BoardCard) {
  if (!raw || typeof raw !== 'object') return question;
  const data = raw as Record<string, unknown>;
  const score = data['confidence'];
  const reason = data['reason'];
  const ask =
    typeof reason === 'string' ? 'Review: ' + reason.slice(0, 320) + ' ' + question : question;
  if (
    typeof score !== 'number' ||
    score < 80 ||
    score > 100 ||
    !Number.isFinite(score) ||
    data['doubt'] !== false ||
    typeof reason !== 'string' ||
    !reason.trim()
  )
    return ask;
  const parent = items.find((i) => i.id === data['parent']);
  const type = data['type'];
  if (typeof type !== 'string') return ask;
  if (data['action'] === 'link') {
    const item = items.find((i) => i.id === data['id']);
    if (
      item &&
      item.type === type &&
      item.parent === data['parent'] &&
      (item.parent === null ||
        level(type) < 0 ||
        (parent && level(parent.type) >= 0 && level(parent.type) + 1 === level(type)))
    )
      return { item };
  }
  if (
    data['action'] === 'create' &&
    type !== 'Epic' &&
    parent &&
    level(parent.type) >= 0 &&
    level(parent.type) + 1 === level(type)
  ) {
    if (items.some((i) => i.title.trim().toLowerCase() === card.title.trim().toLowerCase()))
      return ask;
    return { parent, type };
  }
  return ask;
}

export function workItemQueue(
  store: BoardStore,
  source: WorkItemSource,
  assess: AssessItem,
  notify: Notify | undefined,
  clock: () => Date,
) {
  let closed = false;
  const queued = new Set<string>();
  const now = () => clock().toISOString();
  const ask = (card: BoardCard, message: string) => {
    if (closed || !store.resolveWorkItem(card, message, null, now())) return;
    notify?.({
      botId: card.golemId ?? doctorGolemId,
      title: 'Work item decision · ' + card.title,
      body: message,
      event: { kind: 'attention' },
      target: { kind: 'card', cardId: card.id, boardId: card.boardId },
    });
  };
  async function resolve(board: Board, card: BoardCard) {
    const project = board.azureProjectUrl;
    if (card.workItemReview === 'creating') return ask(card, interrupted);
    if (!project || !azureProjectUrlSchema.safeParse(project).success)
      return ask(
        card,
        'Which Azure DevOps project should this board use? Set its project URL in board settings or paste the exact work item URL here.',
      );
    let current = card;
    try {
      const choice = card.workItemReview?.startsWith('choice:')
        ? workItemChoiceSchema.parse(JSON.parse(card.workItemReview.slice(7)))
        : null;
      const items = await source.list(project, board.name, card.title, choice?.parent);
      if (closed) return;
      const normalize = (title: string) => title.trim().toLowerCase();
      const names = [card.title, '[' + board.name + '] ' + card.title].map(normalize);
      const matches = items.filter((item) => names.includes(normalize(item.title)));
      const exact = matches.length === 1 ? matches[0] : undefined;
      const answer =
        matches.length > 1 || (choice && exact)
          ? 'Existing matches: ' +
            matches
              .slice(0, 10)
              .map((i) => '#' + i.id)
              .join(', ') +
            '. ' +
            question
          : decision(
              exact && normalize(exact.title) === names[1]
                ? {
                    action: 'link',
                    id: exact.id,
                    type: exact.type,
                    parent: exact.parent,
                    confidence: 100,
                    doubt: false,
                    reason: 'Unique project match with board prefix and exact card title.',
                  }
                : choice
                  ? {
                      ...choice,
                      action: 'create',
                      confidence: 100,
                      doubt: false,
                      reason: 'Owner choice. Check the parent and possible duplicates.',
                    }
                  : await assess(board, card, items),
              items,
              card,
            );
      if (closed) return;
      const fresh = store.getBoard(board.id);
      const latest = fresh?.cards.find((c) => c.id === card.id);
      if (
        !latest ||
        fresh?.azureProjectUrl !== project ||
        latest.workItemUrl ||
        latest.workItemReview !== card.workItemReview
      )
        return;
      if (
        latest.title !== card.title ||
        latest.description !== card.description ||
        fresh.name !== board.name ||
        fresh.context !== board.context
      )
        return ask(card, question);
      if (typeof answer === 'string') return ask(card, answer);
      let id: number;
      if (answer.item) id = answer.item.id;
      else {
        if (!store.resolveWorkItem(card, 'creating', null, now())) return;
        current = { ...card, workItemReview: 'creating' };
        id = await source.create(project, card.title, answer.type, answer.parent);
      }
      if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid item');
      if (!closed) store.resolveWorkItem(current, null, project + '/_workitems/edit/' + id, now());
    } catch {
      ask(
        current,
        current.workItemReview === 'creating'
          ? interrupted
          : 'Cannot verify Azure DevOps or the agent assessment. ' + question,
      );
    }
  }
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    try {
      while (!closed && queued.size) {
        const id = queued.values().next().value;
        if (!id) break;
        queued.delete(id);
        if (!store.hasWorkItemTasks(id)) continue;
        const board = store.getBoard(id);
        const card = board?.cards.find((c) => checkingWorkItem(c.workItemReview));
        if (board && card) await resolve(board, card);
      }
    } finally {
      running = false;
    }
  }
  function enqueue(id: string) {
    queued.add(id);
    void drain();
  }
  const leave = store.onBoardChange(enqueue);
  for (const board of store.listBoards()) enqueue(board.id);
  return {
    hasWork: () => running || queued.size > 0,
    close() {
      closed = true;
      leave();
    },
  };
}
