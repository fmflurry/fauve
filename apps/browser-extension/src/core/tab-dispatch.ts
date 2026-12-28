import type { ClientTab, TabAnswer, TabCommandEvent } from '@fauve/shared';
import {
  allowAllRun,
  finishActivity,
  noteRead,
  startActivity,
  type TabActivity,
  type TabReads,
} from './tab-activity';
import type { TabRun } from './tab-approvals';
import type { TabRunReply } from './tab-messages';

export type TabDispatchDeps = {
  readonly allowAll: () => boolean;
  readonly tabs: () => Promise<readonly ClientTab[]>;
  readonly execute: (run: TabRun) => Promise<TabRunReply>;
  readonly answer: (id: string, answer: TabAnswer) => void;
  readonly ask: (event: TabCommandEvent, tabs: readonly ClientTab[]) => void;
  readonly log: (update: (log: readonly TabActivity[]) => TabActivity[]) => void;
  readonly clock?: () => number;
};

export type TabDispatch = {
  readonly command: (event: TabCommandEvent, signal: AbortSignal) => Promise<void>;
  readonly allowed: (run: TabRun) => Promise<TabRunReply>;
};

export function createTabDispatch(deps: TabDispatchDeps): TabDispatch {
  const clock = deps.clock ?? Date.now;
  let queue: Promise<unknown> = Promise.resolve();
  let reads: TabReads = new Map();

  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  const execute = async (run: TabRun): Promise<TabRunReply> => {
    const reply = await deps.execute(run);
    reads = noteRead(reads, run, reply.answer);
    return reply;
  };

  return {
    command: async (event, signal) => {
      if (!deps.allowAll()) {
        const tabs = await deps.tabs();
        if (!signal.aborted) {
          deps.ask(event, tabs);
        }
        return;
      }
      await enqueue(async () => {
        if (signal.aborted) {
          return;
        }
        const tabs = await deps.tabs();
        if (signal.aborted) {
          return;
        }
        if (!deps.allowAll()) {
          deps.ask(event, tabs);
          return;
        }
        const run = allowAllRun(event.command, tabs, reads);
        deps.log((log) => startActivity(log, event, run, clock()));
        const reply = await execute(run);
        deps.answer(event.id, reply.answer);
        deps.log((log) =>
          finishActivity(log, event.id, run.command, reply.answer, reply.secretField),
        );
      });
    },
    allowed: (run) => enqueue(() => execute(run)),
  };
}
