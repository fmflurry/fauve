import {
  describeTabTarget,
  type ClientTab,
  type TabAnswer,
  type TabCommand,
  type TabCommandEvent,
} from '@fauve/shared';
import { freezeTab, webOrigin, type TabRun } from './tab-approvals';

export const activityLimit = 50;
const shownTyped = 60;
const shownError = 160;

export type TabActivity = {
  readonly id: string;
  readonly at: number;
  readonly botName: string;
  readonly kind: TabCommand['kind'];
  readonly action: string;
  readonly origin: string | null;
  readonly outcome: 'running' | 'ok' | 'error';
  readonly error: string | null;
};

const originOf = (url: string): string => webOrigin(url) ?? 'a web page';

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function activityAction(command: TabCommand, secretField: boolean | null): string {
  switch (command.kind) {
    case 'open':
      return `Open ${originOf(command.url)} in a new tab`;
    case 'navigate':
      return `Go to ${originOf(command.url)}`;
    case 'back':
      return 'Go back';
    case 'forward':
      return 'Go forward';
    case 'reload':
      return 'Reload';
    case 'snapshot':
      return 'Read the page';
    case 'screenshot':
      return 'Take a screenshot';
    case 'close_tab':
      return 'Close the tab';
    case 'click':
      return `Click ${clip(describeTabTarget(command.target), 80)}`;
    case 'press':
      return `Press ${command.key}`;
    case 'scroll':
      return `Scroll ${command.dy >= 0 ? 'down' : 'up'} ${Math.abs(command.dy)} px`;
    case 'wait_for':
      return command.text === undefined
        ? `Wait ${command.ms ?? 0} ms`
        : `Wait for "${clip(command.text, shownTyped)}"`;
    case 'type': {
      const typed =
        command.text.length === 0
          ? 'nothing (clear)'
          : secretField === false
            ? `"${clip(command.text, shownTyped)}"`
            : `${'•'.repeat(Math.min(command.text.length, 8))} (${command.text.length} hidden characters)`;
      return `Type ${typed} into ${clip(describeTabTarget(command.target), 80)}${command.submit ? ' and press Enter' : ''}`;
    }
  }
}

export function startActivity(
  log: readonly TabActivity[],
  event: TabCommandEvent,
  run: TabRun,
  now: number,
): TabActivity[] {
  if (log.some((entry) => entry.id === event.id)) {
    return [...log];
  }
  const command = run.command;
  const entry: TabActivity = {
    id: event.id,
    at: now,
    botName: event.botName,
    kind: command.kind,
    action: activityAction(command, null),
    origin: command.kind === 'open' ? webOrigin(command.url) : run.origin,
    outcome: 'running',
    error: null,
  };
  return [entry, ...log].slice(0, activityLimit);
}

export function finishActivity(
  log: readonly TabActivity[],
  id: string,
  command: TabCommand,
  answer: TabAnswer,
  secretField: boolean | null,
): TabActivity[] {
  return log.map((entry) =>
    entry.id !== id
      ? entry
      : {
          ...entry,
          action: activityAction(command, secretField),
          outcome: answer.ok ? 'ok' : 'error',
          error: answer.ok ? null : clip(`${answer.code}: ${answer.error}`, shownError),
        },
  );
}

const aimed = new Set<TabCommand['kind']>(['click', 'type', 'press', 'scroll']);

export type TabReads = ReadonlyMap<string, string>;

export function allowAllRun(
  command: TabCommand,
  tabs: readonly ClientTab[],
  reads: TabReads,
): TabRun {
  const { run } = freezeTab(command, tabs);
  const tabId = run.command.kind === 'open' ? undefined : run.command.tabId;
  if (!aimed.has(command.kind) || tabId === undefined || run.origin === null) {
    return run;
  }
  const read = reads.get(tabId);
  return read === undefined ? run : { ...run, origin: read };
}

export function noteRead(reads: TabReads, run: TabRun, answer: TabAnswer): TabReads {
  const command = run.command;
  if (command.kind === 'open' || command.tabId === undefined || !answer.ok) {
    return reads;
  }
  const next = new Map(reads);
  if (command.kind === 'close_tab') {
    next.delete(command.tabId);
    return next;
  }
  if (command.kind !== 'snapshot' && command.kind !== 'screenshot') {
    return reads;
  }
  const origin = answer.result.tab === null ? null : webOrigin(answer.result.tab.url);
  if (origin === null) {
    next.delete(command.tabId);
  } else {
    next.set(command.tabId, origin);
  }
  return next;
}
