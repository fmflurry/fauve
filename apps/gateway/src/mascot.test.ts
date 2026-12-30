import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { skipByScript } from './routine-check.js';
import { randomUUID } from 'node:crypto';
import { openBotStore, type BotStore } from './store.js';
import { runDueRoutines, runRoutine } from './routines.js';
import { offer, decide, overview, specialist, preparedness } from './mascot.js';
import type { DecisionGate } from './decision-gate.js';
import type { ModelProvider } from './echo-provider.js';
import type { CalendarEvent } from '@fauve/shared';
const at = new Date('2026-12-27T09:00:00Z');
const owner = '11111111-2222-4333-8444-555555555555';
const stores: BotStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
});
function setup() {
  const s = openBotStore(':memory:');
  stores.push(s);
  s.createBot({ id: owner, name: 'Jeff', createdAt: at.toISOString() });
  s.writeSettings({ companionId: owner });
  const calls: string[] = [];
  const notices: string[] = [];
  const evidence: string[] = [];
  const tick = async (hour: number, answers: string[]) => {
    const time = new Date(at.getTime() + hour * 3600000);
    const provider: ModelProvider = {
      id: 'echo',
      async *complete(turn) {
        calls.push(turn.botName);
        evidence.push(JSON.stringify([turn.context, turn.messages]));
        turn.usage?.({
          inputTokens: 8,
          outputTokens: 2,
          totalTokens: 10,
          cacheReadTokens: null,
          cacheWriteTokens: null,
          cost: null,
          costCurrency: null,
        });
        yield answers.shift() ?? 'NO_REPLY';
      },
    };
    await runDueRoutines(
      {
        store: s,
        provider,
        ids: randomUUID,
        clock: () => time,
        now: () => time,
        notify: (n) => notices.push(n.title),
      },
      time,
    );
  };
  const approve = (id: string) => decide(s, owner, { kind: 'approve', id }, at);
  return { s, tick, calls, notices, approve, evidence };
}
const watch = {
  kind: 'watch',
  name: 'Studio',
  prompt: 'Notify below EUR 2000',
  schedule: '0 * * * *',
  until: '2026-12-27T13:00:00Z',
};
describe('mascot plans', () => {
  it('runs only after approval and ends once on positive evidence', async () => {
    const { s, tick, calls, approve } = setup();
    const id = offer(s, owner, watch, at)!;
    expect(id).toBeTruthy();
    expect(s.listRoutines(owner)).toEqual([]);
    expect(approve(id)).toBe(true);
    expect(approve(id)).toBe(false);
    await tick(1, ['NO_REPLY']);
    await tick(2, ['MATCH: Studio EUR 1850']);
    await tick(3, []);
    expect(calls).toEqual(['Jeff', 'Jeff']);
    expect(overview(s, owner, at).plans[0]?.status).toBe('done');
    expect(s.getRoutine(id)?.nextRunAt).toBeNull();
  });
  it('expires missed watches even when no run is due without calling a model', async () => {
    const { s, tick, calls, approve, notices } = setup();
    const id = offer(s, owner, watch, at)!;
    approve(id);
    await tick(4, []);
    await tick(6, []);
    expect(calls).toEqual([]);
    expect(notices).toHaveLength(1);
    expect(overview(s, owner, at).plans[0]?.status).toBe('expired');
    expect(offer(s, owner, { ...watch, schedule: 'bad' }, at)).toBeNull();
    expect(offer(s, owner, { ...watch, until: at.toISOString() }, at)).toBeNull();
  });
  it('chains separate specialist turns and returns the last result through Jeff', async () => {
    const { s, tick, calls, approve, notices, evidence } = setup();
    const id = offer(
      s,
      owner,
      {
        kind: 'workflow',
        name: 'News',
        prompt: 'Digest',
        schedule: '0 * * * *',
        steps: [
          { role: 'researcher', task: 'Find news', filter: true },
          { role: 'writer', task: 'Summarise' },
        ],
      },
      at,
    )!;
    expect(approve(id)).toBe(true);
    await tick(1, ['NO_MATCH']);
    expect(calls).toHaveLength(1);
    expect(notices).toEqual([]);
    await tick(2, ['Fact', 'Draft', 'Final']);
    expect(notices).toEqual(['News']);
    expect(evidence.at(-2)).toContain('Message sent from: Fauve workflow step');
    expect(evidence.at(-1)).toContain('Message sent from: Fauve scheduled routine');
    expect(evidence.at(-2)).toContain('Fact');
    expect(evidence.at(-1)).toContain('Draft');
    expect(s.autonomy.view(owner, at, []).routines[0]?.spending.tokens).toBe(40);
    expect(calls).toHaveLength(4);
    expect(calls.at(-1)).toBe('Jeff');
    expect(new Set(calls).size).toBe(3);
    expect(s.listRoutineRuns(id)[0]?.output).toContain('Final');
    expect(decide(s, owner, { kind: 'stop', id }, at)).toBe(true);
    await tick(3, []);
    expect(calls).toHaveLength(4);
  });
  it('carries long evidence through six stages without exceeding the chat message limit', async () => {
    const { s, tick, calls, approve, evidence } = setup();
    const id = offer(
      s,
      owner,
      {
        kind: 'workflow',
        name: 'Long brief',
        prompt: 'Summarise',
        steps: ['researcher', 'analyst', 'planner', 'coder', 'writer', 'reviewer'].map((role) => ({
          role,
          task: 'Check evidence',
        })),
      },
      at,
    )!;
    expect(approve(id)).toBe(true);
    await tick(1, [
      ...Array.from({ length: 6 }, (_, i) => 'Evidence ' + i + ' ' + 'a'.repeat(3500)),
      'Final result',
    ]);
    expect(calls).toHaveLength(7);
    expect(evidence.at(-1)).toContain('Evidence 5');
    expect(s.listRoutineRuns(id)[0]?.output).toContain('Final result');
  });
  it('keeps stopped watches stopped for direct agenda runs, even after clearing history', async () => {
    const { s, approve } = setup();
    const id = offer(s, owner, watch, at)!;
    approve(id);
    const r = s.getRoutine(id)!;
    let calls = 0;
    const provider: ModelProvider = {
      id: 'echo',
      async *complete() {
        calls++;
        yield 'NO_REPLY';
      },
    };
    const deps = { store: s, provider, clock: () => new Date(watch.until), ids: randomUUID };
    await runRoutine(deps, r);
    expect(calls).toBe(0);
    expect(decide(s, owner, { kind: 'stop', id }, at)).toBe(true);
    await runRoutine(deps, r);
    expect(calls).toBe(0);
  });
  it('checks original values with quotes before storing a skill', () => {
    const { s } = setup();
    const secret = 'frag"ment-4444';
    s.redactableSecretsFor = () => new Map([['TEST', secret]]);
    expect(
      offer(s, owner, { kind: 'skill', name: 'test', prompt: 'Write ' + secret }, at),
    ).toBeNull();
  });
  it('honors aggregate budget before the second specialist', async () => {
    const { s, approve, tick, calls } = setup();
    const id = offer(
      s,
      owner,
      {
        kind: 'workflow',
        name: 'Brief',
        prompt: 'Final',
        steps: [
          { role: 'writer', task: 'draft' },
          { role: 'reviewer', task: 'check' },
        ],
      },
      at,
    )!;
    expect(approve(id)).toBe(true);
    s.autonomy.edit(owner, {
      kind: 'routine',
      routineId: id,
      policy: { dailyTokens: 5, goal: null },
    });
    await tick(1, ['draft', 'review', 'final']);
    expect(calls).toHaveLength(1);
  });
  it('reuses private specialists independently from manually named golems', () => {
    const { s } = setup();
    const manual = s.createBot({
      id: randomUUID(),
      name: 'Researcher',
      createdAt: at.toISOString(),
    });
    const a = specialist(s, owner, 'researcher', at)!;
    expect(a.id).not.toBe(manual.id);
    expect(s.followUps.view(at).chats.map((c) => c.id)).not.toContain(a.id);
    const member = randomUUID();
    s.createMember({ id: member, name: 'Anne', createdAt: at.toISOString() });
    s.updateMember(member, { golemIds: [a.id] });
    expect(s.golemShared(a.id)).toBe(false);
    expect(specialist(s, owner, 'researcher', at)?.id).toBe(a.id);
    expect(specialist(s, manual.id, 'writer', at)).toBeNull();
    expect(specialist(s, owner, 'admin', at)).toBeNull();
  });
  it('does not disclose or launch a proposal after sharing or switching mascot', () => {
    const { s, approve } = setup();
    const id = offer(s, owner, watch, at)!;
    const member = randomUUID();
    s.createMember({ id: member, name: 'Anne', createdAt: at.toISOString() });
    s.updateMember(member, { golemIds: [owner] });
    expect(s.golemShared(owner)).toBe(false);
    s.writeSettings({ companionId: null });
    expect(approve(id)).toBe(false);
    s.updateMember(member, { golemIds: [owner] });
    expect(s.golemShared(owner)).toBe(true);
    expect(s.automation.get(id)).toBeNull();
    expect(approve(id)).toBe(false);
    expect(offer(s, owner, watch, at)).toBeNull();
  });
  it('saves reviewed skills only, rejects secrets and never overwrites existing skills', () => {
    const { s, approve } = setup();
    const proposed = {
      kind: 'skill',
      name: 'triage',
      prompt: 'Inspect the service state. Restart only after approval. Verify the health check.',
    };
    expect(offer(s, owner, { ...proposed, prompt: 'password=supersecret' }, at)).toBeNull();
    const id = offer(s, owner, proposed, at)!;
    expect(s.listEnabledSkills(owner)).toHaveLength(0);
    expect(approve(id)).toBe(true);
    expect(s.listEnabledSkills(owner)[0]?.body).toContain('Inspect');
    expect(offer(s, owner, proposed, at)).toBeNull();
  });
  it('simulates a check on quiet chat history and changes only after confirmation', async () => {
    const { s, tick } = setup();
    const id = randomUUID();
    s.insertRoutine({
      id,
      botId: owner,
      name: 'Summarise this chat',
      kind: 'cron',
      schedule: '0 * * * *',
      prompt: 'Summarise this chat',
      createdAt: at.toISOString(),
      nextRunAt: at.toISOString(),
      quiet: true,
    });
    for (let i = 0; i < 5; i++) await tick(i, ['NO_REPLY']);
    expect(overview(s, owner, at).savings).toMatchObject([{ id, skips: 4 }]);
    expect(s.autonomy.planFor(id).check).toBeUndefined();
    const dir = await mkdtemp(join(tmpdir(), 'check-'));
    try {
      const script = overview(s, owner, at).savings[0]?.script ?? '';
      const routine = s.getRoutine(id)!;
      await writeFile(join(dir, 'check'), script, { mode: 0o700 });
      expect(await skipByScript('check', routine, dir, false)).toBe(true);
      expect(await skipByScript('check', routine, dir, true)).toBe(false);
      expect(await skipByScript('check', routine, dir)).toBe(false);
      expect(await skipByScript('check', { ...routine, id: randomUUID() }, dir, false)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    s.updateRoutine(id, {
      name: 'News',
      prompt: 'Check tomorrow’s weather',
      schedule: '0 * * * *',
      quiet: true,
    });
    expect(overview(s, owner, at).savings).toEqual([]);
    s.updateRoutine(id, {
      name: 'Chat',
      prompt: 'Summarise this chat',
      schedule: '0 * * * *',
      quiet: true,
    });
    expect(decide(s, owner, { kind: 'optimize', id, prompt: 'old' }, at)).toBe(false);
    expect(decide(s, owner, { kind: 'optimize', id, prompt: 'Summarise this chat' }, at)).toBe(
      true,
    );
    expect(s.autonomy.planFor(id).check).toBe('new-messages');
    expect(overview(s, owner, at).savings).toEqual([]);
  });
  it('respects autonomous mode for watch and workflow automations without waiting on approval', async () => {
    const { s, approve } = setup();
    const watchId = offer(s, owner, watch, at)!;
    const workflowId = offer(
      s,
      owner,
      {
        kind: 'workflow',
        name: 'Board review',
        prompt: 'Synthesise',
        schedule: '0 * * * *',
        steps: [{ role: 'researcher', task: 'Check board' }],
      },
      at,
    )!;
    expect(approve(watchId)).toBe(true);
    expect(approve(workflowId)).toBe(true);

    const runWith = async (autonomous: boolean, routineId: string) => {
      const seenAutonomous: boolean[] = [];
      const answers: string[] = [];
      const wait = vi.fn(async () => 'expired' as const);
      const gate: DecisionGate = {
        wait,
        settle: () => false,
        expireDue: () => [],
      };
      const provider: ModelProvider = {
        id: 'acp',
        async *complete(turn) {
          seenAutonomous.push(turn.autonomous === true);
          let decision = '';
          yield {
            kind: 'permission',
            toolKind: 'other',
            summary: 'list_cards',
            answer: (value) => {
              decision = value;
              answers.push(value);
            },
          };
          yield decision === 'allow_once' ? 'Board checked' : 'tool_denied';
        },
      };
      const time = new Date(at.getTime() + 3600000);
      await runRoutine(
        {
          store: s,
          provider,
          ids: randomUUID,
          clock: () => time,
          now: () => time,
          gate,
          autonomous: () => autonomous,
        },
        s.getRoutine(routineId)!,
      );
      return { seenAutonomous, answers, waits: wait.mock.calls.length };
    };

    const watchOn = await runWith(true, watchId);
    expect(watchOn).toEqual({ seenAutonomous: [true], answers: ['allow_once'], waits: 0 });
    expect(
      s
        .listApprovals({ botId: owner })
        .flatMap((approval) => s.listAudit(approval.id).map((event) => event.kind)),
    ).toContain('allowed_autonomous');

    const workflowOn = await runWith(true, workflowId);
    expect(workflowOn).toEqual({
      seenAutonomous: [true, true],
      answers: ['allow_once', 'allow_once'],
      waits: 0,
    });

    const watchOff = await runWith(false, watchId);
    expect(watchOff).toEqual({ seenAutonomous: [false], answers: ['reject'], waits: 1 });

    const workflowOff = await runWith(false, workflowId);
    expect(workflowOff).toEqual({
      seenAutonomous: [false, false],
      answers: ['reject', 'reject'],
      waits: 2,
    });
  });

  it('anticipates overlapping events and suppresses unrelated or past events', () => {
    const calendar = (start: string, end: string, title: string) =>
      ({
        id: title,
        start,
        end,
        title,
        startMs: Date.parse(start),
        allDay: false,
        calendarId: 'other',
      }) as CalendarEvent;
    const events = [
      calendar('2026-12-27T10:00Z', '2026-12-27T11:00Z', 'Paris'),
      calendar('2026-12-27T10:30Z', '2026-12-27T12:00Z', 'Review'),
    ];
    expect(preparedness(events, [], at)[0]?.title).toContain('Paris');
    expect(preparedness(events, [], new Date('2026-12-28'))).toHaveLength(0);
  });
});
