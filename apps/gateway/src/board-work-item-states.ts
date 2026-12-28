import { azureProjectUrlSchema, type Board, type BoardCard } from '@fauve/shared';
import type { BoardStore } from './board-store.js';
import {
  requiredFields,
  type WorkItemState,
  type WorkItemStates,
} from './azure-work-item-states.js';

type Status = NonNullable<BoardCard['workItemSync']>;
type Job = { id: number; cards: BoardCard[] };

function linkedId(project: string, url: string): number | null {
  const canonical = url.replace(
    /^https:\/\/([a-z0-9-]+)\.visualstudio\.com\//i,
    'https://dev.azure.com/$1/',
  );
  if (canonical.slice(0, project.length).toLowerCase() !== project.toLowerCase()) return null;
  const path = canonical.slice(project.length).split(/[?#]/, 1)[0]!;
  // A team name may appear between the project and the edit route.
  const match =
    /^(?:\/(?!\.{1,2}\/)(?:[a-z0-9_.-]|%20)+)?\/_workitems\/edit\/([1-9]\d{0,9})\/?$/i.exec(path);
  if (!match) return null;
  const id = Number(match[1]);
  return id <= 2147483647 ? id : null;
}

function pending(card: BoardCard, retry: boolean) {
  const status = card.workItemSync;
  return (
    !status ||
    (retry && (typeof status === 'object' || ['retry', 'merge', 'shared'].includes(status)))
  );
}

function sameJob(latest: Board | null, before: Board, job: Job): boolean {
  const project = before.azureProjectUrl;
  if (
    !project ||
    !latest?.syncWorkItemStates ||
    latest.azureProjectUrl !== project ||
    latest.requirePrMerge !== before.requirePrMerge ||
    JSON.stringify(latest.resolutionDefaults) !== JSON.stringify(before.resolutionDefaults)
  )
    return false;
  const now = latest.cards.filter(
    (c) => c.workItemUrl && linkedId(project, c.workItemUrl) === job.id,
  );
  return (
    now.length === job.cards.length &&
    job.cards.every((card) =>
      now.some(
        (c) =>
          c.id === card.id &&
          c.column === card.column &&
          c.workItemUrl === card.workItemUrl &&
          c.runCount === card.runCount &&
          c.checkedOut === card.checkedOut &&
          c.pullRequests?.join(',') === card.pullRequests?.join(','),
      ),
    )
  );
}

async function applyState(
  source: WorkItemStates,
  board: Board,
  job: Job,
  item: WorkItemState,
  merged: (card: BoardCard) => Promise<boolean>,
  current: () => boolean,
): Promise<Status> {
  const project = board.azureProjectUrl!;
  const done = job.cards.every((c) => c.column === 'done');
  const started = job.cards.some((c) => c.column === 'running' || c.column === 'review');
  if (['Closed', 'Resolved', 'Removed'].includes(item.state)) return 'checked';
  if (!done && !started) return 'checked';
  if (item.state !== 'New' && item.state !== 'Active') return 'unsupported';
  if (!done && item.state === 'Active') return 'checked';
  // Until Azure's revision or the board defaults change, repeating a
  // rejected PATCH for missing fields would have the same outcome.
  for (const { workItemSync } of job.cards) {
    if (
      done &&
      workItemSync &&
      typeof workItemSync === 'object' &&
      workItemSync.revision === item.revision &&
      workItemSync.type === item.type
    )
      return workItemSync;
  }
  if (done && board.requirePrMerge !== false) {
    for (const card of job.cards) {
      if (card.pullRequests?.length && !(await merged(card))) return 'merge';
    }
  }
  if (!current()) return 'retry';
  try {
    await source.update(project, item, done ? 'Resolved' : 'Active');
  } catch (error) {
    const required = done && requiredFields(error, item);
    if (!required) return 'retry';
    const defaults =
      board.resolutionDefaults?.filter(
        (entry) => entry.type === required.type && required.fields.includes(entry.field),
      ) ?? [];
    if (defaults.length !== required.fields.length) return required;
    // The failed request changed nothing. Apply only those missing fields in
    // the same guarded patch as the state, against the very same revision.
    if (!current()) return 'retry';
    await source.update(project, item, 'Resolved', defaults);
  }
  return 'checked';
}

// A slow assessment of an unlinked card must not hold up the QA handoff
// of one whose identity is known. Each board fits in one Azure batch.
export function workItemStateQueue(
  store: BoardStore,
  source: WorkItemStates,
  merged: (card: BoardCard) => Promise<boolean>,
) {
  let closed = false;
  let running = false;
  let dirty = false;
  let retryDue = false;

  async function sync(board: Board, retry: boolean) {
    const project = azureProjectUrlSchema.safeParse(board.azureProjectUrl).data;
    if (!project || !board.syncWorkItemStates) return;
    const groups = new Map<number, Job>();
    for (const card of board.cards) {
      if (!card.workItemUrl) continue;
      const id = linkedId(project, card.workItemUrl);
      if (id === null) {
        if (pending(card, retry)) store.markWorkItemSync(card, 'project');
        continue;
      }
      const job = groups.get(id) ?? { id, cards: [] };
      job.cards.push(card);
      groups.set(id, job);
    }
    const jobs = [...groups.values()].filter((job) => job.cards.some((c) => pending(c, retry)));
    if (!jobs.length) return;
    const items = await source
      .read(
        project,
        jobs.map((job) => job.id),
      )
      .catch(() => null);
    const results = new Map<Job, Status>();
    for (const job of jobs) {
      if (closed) return;
      const current = () => !closed && sameJob(store.getBoard(board.id), board, job);
      const item = items?.get(job.id);
      const status = item
        ? await applyState(source, board, job, item, merged, current).catch(() => 'retry' as const)
        : 'retry';
      results.set(job, status);
    }
    if (closed) return;
    // Reconcile against one fresh snapshot, so a backfill does not reload
    // and broadcast the entire board once per already-finished ticket.
    const latest = store.getBoard(board.id);
    for (const [job, status] of results) {
      if (!sameJob(latest, board, job)) continue;
      const state = items?.get(job.id)?.state;
      const shared =
        (state === 'Active' || state === 'New') && job.cards.some((c) => c.column !== 'done');
      for (const card of job.cards) {
        store.markWorkItemSync(
          card,
          shared && card.column === 'done' && status === 'checked' ? 'shared' : status,
        );
      }
    }
  }

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (!closed && dirty) {
        dirty = false;
        const retry = retryDue;
        retryDue = false;
        for (const id of store.workItemSyncBoards(retry)) {
          if (closed) break;
          const board = store.getBoard(id);
          if (board) await sync(board, retry);
        }
      }
    } finally {
      running = false;
    }
  }

  function enqueue(retry: boolean) {
    dirty = true;
    retryDue ||= retry;
    void drain();
  }
  const leave = store.onBoardChange(() => enqueue(false));
  const timer = setInterval(() => enqueue(true), 5 * 60_000);
  timer.unref();
  enqueue(true);
  return {
    hasWork: () => running,
    close() {
      closed = true;
      leave();
      clearInterval(timer);
    },
  };
}
