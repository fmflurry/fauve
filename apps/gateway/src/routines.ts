import { messageMaxLength, type Routine } from '@fauve/shared';
import { quietReply, runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import { goalContext, evaluateGoal } from './goals.js';
import { redactOwnerMessage } from './owner-secrets.js';
import { skipByScript } from './routine-check.js';
import { collectSteps, expireWatches, running } from './mascot-run.js';
import { nextCron } from './cron.js';

export type RoutineResult = 'kept' | 'quiet' | 'failed';

export function hookAddition(body: unknown): string | null {
  if (body === null || body === undefined) {
    return '';
  }
  if (nestedDeeperThan(body, hookMaxDepth)) {
    return null;
  }
  if (typeof body === 'object' && !Array.isArray(body)) {
    const keys = Object.keys(body);
    if (keys.length === 0) {
      return '';
    }
    const text = (body as Record<string, unknown>)['text'];
    if (keys.length === 1 && typeof text === 'string') {
      return text;
    }
  }
  try {
    return JSON.stringify(body) ?? null;
  } catch {
    return null;
  }
}

export const hookMaxDepth = 64;

function nestedDeeperThan(value: unknown, max: number): boolean {
  const pending: { readonly value: unknown; readonly depth: number }[] = [{ value, depth: 0 }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (typeof next.value !== 'object' || next.value === null) {
      continue;
    }
    const depth = next.depth + 1;
    if (depth > max) {
      return true;
    }
    for (const child of Object.values(next.value)) {
      pending.push({ value: child, depth });
    }
  }
  return false;
}

export function routineContent(prompt: string, extra?: string): string {
  const addition = extra?.trim() ?? '';
  return addition.length === 0 ? prompt : `${prompt}\n${addition}`;
}

export async function runRoutine(
  deps: ChatTurnDeps,
  routine: Routine,
  trigger?: { source: 'calendar' | 'webhook'; text: string },
  runId: string = deps.ids(),
  slot?: { resume: string | null },
): Promise<RoutineResult> {
  const plan = deps.store.automation.get(routine.id);
  if (plan) {
    if (plan.draft.kind === 'watch') expireWatches(deps, deps.now?.() ?? deps.clock());
    if (!running(deps, routine)) return 'failed';
    deps = { ...deps, autonomous: () => false };
  }
  const content = routineContent(routine.prompt, trigger?.text);
  const autonomy = deps.store.autonomy;
  const goal = autonomy.planFor(routine.id).goal;
  const routineContext = goalContext(
    deps.store,
    routine.botId,
    routine.id,
    goal,
    slot?.resume ?? null,
  );
  deps.store.startRoutineRun({
    id: runId,
    queued: slot !== undefined,
    routineId: routine.id,
    botId: routine.botId,
    startedAt: deps.clock().toISOString(),
  });
  // A file can arrive before the last words. The final event can repeat the last message.
  const replies = new Set<string>();
  const finish = (result: RoutineResult, output: string): void => {
    if (plan) {
      const a = deps.store.automation;
      a.progress(routine.id, 0, result);
      if (plan.draft.kind === 'watch' && result === 'kept' && /^MATCH:\s*\S/.test(output.trim()))
        a.finish(routine.id, 'done');
      if (routine.once) a.finish(routine.id, result === 'failed' ? 'failed' : 'done');
    }
    const observation =
      goal &&
      result !== 'failed' &&
      JSON.stringify(goal) === JSON.stringify(autonomy.planFor(routine.id).goal)
        ? evaluateGoal(goal, output)
        : null;
    deps.store.finishRoutineRun(
      runId,
      result,
      output.slice(0, messageMaxLength),
      deps.clock().toISOString(),
      observation,
      result === 'kept' ? [...replies] : undefined,
    );
  };
  const blocked = autonomy.budgetError(routine.botId, deps.now?.() ?? new Date(), routine.id);
  if (blocked) {
    finish('failed', blocked);
    return 'failed';
  }
  let userId: string | null = null;
  let assistantId: string | null = null;
  let assistant = '';
  let asked = true;
  let failed: string | null = null;
  const dropPrompt = (): void => {
    if (routine.quiet && userId !== null) {
      deps.store.deleteMessage(userId);
    }
  };
  const previousRunAt = slot?.resume
    ? (deps.store.listRoutineRuns(routine.id).find((run) => run.result !== 'failed')?.startedAt ??
      null)
    : deps.store.routineLastRun(routine.id);
  let progressSaved = false;
  const saveProgress = (progress: string) => {
    autonomy.checkpoint(runId, redactOwnerMessage(deps.store, routine.botId, progress));
    progressSaved = true;
  };
  deps.store.setRoutineLastRun(routine.id, deps.clock().toISOString());
  const stop = new AbortController();
  let leave: () => void = () => undefined;
  try {
    leave =
      deps.trackTurn?.(routine.botId, stop, { kind: 'routine', label: routine.name }) ??
      (() => undefined);
    const context = plan ? await collectSteps(deps, routine, plan, stop) : '';
    if (context === null) {
      finish('quiet', 'Condition not met');
      return 'quiet';
    }
    if (plan && (!running(deps, routine) || stop.signal.aborted))
      throw new Error('Workflow stopped');
    for await (const event of runChatTurn(deps, {
      botId: routine.botId,
      content,
      requestId: deps.ids(),
      quiet: routine.quiet,
      routine: true,
      routineSource: trigger?.source ?? (routine.kind === 'cron' ? 'scheduled' : 'webhook'),
      routineName: routine.name,
      usage: { routineId: routine.id, task: routine.name },
      previousRunAt,
      routineContext: (routineContext ?? '') + context,
      ...(goal ? { saveProgress } : {}),
      signal: stop.signal,
    })) {
      if (event.type === 'chat.ack') {
        userId = event.userMessage.id;
      } else if (event.type === 'chat.message' && event.message.role === 'assistant') {
        replies.add(event.message.id);
      } else if (
        !progressSaved &&
        event.type === 'chat.status' &&
        (event.kind === 'tool' || event.kind === 'intent')
      ) {
        autonomy.checkpoint(runId, redactOwnerMessage(deps.store, routine.botId, event.status));
      } else if (event.type === 'chat.done') {
        assistantId = event.assistantMessage.id;
        replies.add(assistantId);
        assistant = event.assistantMessage.content;
        asked = event.notify ?? true;
      } else if (event.type === 'chat.error') {
        failed = event.message;
      }
    }
  } catch (error) {
    dropPrompt();
    finish('failed', error instanceof Error ? error.message : 'The routine failed');
    throw error;
  } finally {
    leave();
  }
  if (deps.store.getBot(routine.botId) === null) {
    return 'failed';
  }
  dropPrompt();
  if (failed !== null) {
    deps.store.appendMessage({
      id: deps.ids(),
      botId: routine.botId,
      role: 'assistant',
      content: failed,
      createdAt: deps.clock().toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
    });
    finish('failed', failed);
    deps.notify?.({
      title: `${routine.name} failed`,
      body: failed,
      botId: routine.botId,
      event: { kind: 'attention' },
    });
    return 'failed';
  }
  if (routine.quiet && assistantId !== null) {
    const said = assistant.trim();
    if (said.length === 0 || said.endsWith(quietReply)) {
      deps.store.deleteMessage(assistantId);
      finish('quiet', assistant);
      return 'quiet';
    }
  }
  finish('kept', assistant);
  deps.notify?.({
    title: routine.name,
    body: assistant,
    botId: routine.botId,
    event: { kind: 'reply', asked },
  });
  return 'kept';
}

export async function runDueRoutines(deps: ChatTurnDeps, now: Date): Promise<number> {
  const { store, queue } = deps;
  const autonomy = store.autonomy;
  autonomy.consolidate(now);
  expireWatches(deps, now);
  const due = store.listDueRoutines(now.toISOString());
  const held = (r: Routine) => queue?.holds(r.botId, 'routine:' + r.id) === true;
  async function dispatch(r: Routine, resume: string | null) {
    if (held(r) || autonomy.budgetError(r.botId, now, r.id)) return;
    const plan = store.automation.get(r.id);
    if (plan && !running(deps, r)) {
      store.automation.finish(r.id, 'stopped');
      autonomy.consume(r.id);
      store.markRoutineRun(r.id, null);
      return;
    }
    const run = () => runDue(deps, r, now, resume);
    if (!queue) return run();
    const ahead = queue.enqueue(r.botId, {
      kind: 'routine',
      key: 'routine:' + r.id,
      label: r.name,
      run,
    });
    if (ahead > 0)
      deps.log?.('routines: ' + r.id + ' queued behind ' + ahead + ' run(s) of bot ' + r.botId);
  }
  const pending = autonomy.pending();
  const waiting = new Set(pending.map((item) => item.id));
  for (const item of pending) {
    const routine = store.getRoutine(item.id);
    if (routine) await dispatch(routine, item.resume);
  }
  for (const listed of due) {
    const routine = store.getRoutine(listed.id);
    if (!routine || routine.nextRunAt === null || routine.nextRunAt > now.toISOString()) continue;
    const skip = held(routine) || waiting.has(listed.id);
    autonomy.queue(routine.id, nextRunAfter(routine, now), skip);
    if (skip) {
      deps.log?.('routines: ' + routine.id + ' still waits for its golem; this slot is skipped');
      continue;
    }
    await dispatch(routine, null);
  }
  return due.length;
}

async function runDue(
  deps: ChatTurnDeps,
  listed: Routine,
  now: Date,
  resume: string | null,
): Promise<void> {
  const routine = deps.store.getRoutine(listed.id);
  if (routine === null || deps.store.getBot(routine.botId) === null) {
    return;
  }
  const plan = deps.store.automation.get(routine.id);
  if (plan) {
    expireWatches(deps, deps.now?.() ?? deps.clock());
    if (!running(deps, routine)) return;
  }
  try {
    if (deps.store.autonomy.budgetError(routine.botId, deps.now?.() ?? new Date(), routine.id))
      return;
    const autonomy = deps.store.autonomy;
    const check =
      resume === null && !routine.once && routine.kind === 'cron'
        ? autonomy.planFor(routine.id).check
        : undefined;
    const cursor = check ? autonomy.chatCursor(routine.botId, routine.id) : null;
    let skip = check === 'new-messages' && cursor !== null && cursor.last === cursor.latest;
    let current = routine;
    if (check && typeof check === 'object' && !deps.store.golemShared(routine.botId)) {
      skip = await skipByScript(check.script, routine, undefined, cursor?.last !== cursor?.latest);
      const refreshed = deps.store.getRoutine(routine.id);
      if (!refreshed) return;
      const policy = autonomy.planFor(routine.id).check;
      skip =
        skip &&
        !deps.store.golemShared(routine.botId) &&
        typeof policy === 'object' &&
        policy.script === check.script &&
        refreshed.prompt === routine.prompt &&
        refreshed.schedule === routine.schedule;
      current = refreshed;
    }
    const id = deps.ids();
    if (skip) {
      const at = deps.clock().toISOString();
      deps.store.startRoutineRun({
        id,
        queued: true,
        routineId: routine.id,
        botId: routine.botId,
        startedAt: at,
      });
      deps.store.finishRoutineRun(
        id,
        'quiet',
        'No change · skipped before model · 0 tokens',
        at,
        null,
      );
    } else {
      const result = await runRoutine(deps, current, undefined, id, { resume });
      if (
        cursor &&
        result !== 'failed' &&
        JSON.stringify(autonomy.planFor(routine.id).check) === JSON.stringify(check) &&
        deps.store.getRoutine(routine.id)?.schedule === routine.schedule &&
        deps.store.getRoutine(routine.id)?.prompt === routine.prompt
      ) {
        autonomy.saveChatCursor(routine.id, cursor.latest);
      }
    }
  } catch {
    if (deps.store.getBot(routine.botId) === null) {
      return;
    }
    deps.store.appendMessage({
      id: deps.ids(),
      botId: routine.botId,
      role: 'assistant',
      content: 'The routine failed.',
      createdAt: deps.clock().toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
    });
    deps.notify?.({
      title: `${routine.name} failed`,
      body: 'The routine failed.',
      botId: routine.botId,
      event: { kind: 'attention' },
    });
  }
  const after = deps.store.getRoutine(routine.id);
  if (after === null) {
    return;
  }
  const ended = new Date(Math.max(now.getTime(), deps.clock().getTime()));
  if (plan && !running(deps, after)) {
    deps.store.markRoutineRun(routine.id, null);
    return;
  }
  let next = nextRunAfter(after, ended);
  if (
    next &&
    after.quiet &&
    after.schedule === routine.schedule &&
    deps.store.autonomy.planFor(after.id).goal?.adaptive
  ) {
    const results = deps.store.autonomy.results(after.id);
    const runs = deps.store.listRoutineRuns(after.id);
    let streak = 0;
    for (const run of runs) {
      const outcome = results.find((row) => row.id === run.id);
      if (run.result !== 'quiet' || !outcome?.met || outcome.rating === 'correction') break;
      streak++;
    }
    const skip = streak >= 4 ? 3 : streak >= 2 ? 1 : 0;
    for (let i = 0; i < skip; i++) {
      const later = nextRunAfter(after, new Date(next));
      if (!later || Date.parse(later) > ended.getTime() + 86_400_000) break;
      next = later;
    }
  }
  deps.store.markRoutineRun(routine.id, next);
}

function nextRunAfter(routine: Routine, now: Date): string | null {
  if (routine.once === true || routine.schedule === null) {
    return null;
  }
  return nextCron(routine.schedule, now)?.toISOString() ?? null;
}
