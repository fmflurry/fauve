import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerEvent } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { runChatTurn } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import { EchoModelProvider, type ModelProvider, type ModelTurn } from './echo-provider.js';
import type { PushNote } from './push.js';
import { openBotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
};

function ids(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
  };
}

class ManualGate implements DecisionGate {
  waits = 0;
  private resolve: ((result: ApprovalWaitResult) => void) | null = null;

  wait(): Promise<ApprovalWaitResult> {
    this.waits += 1;
    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  settle(_id: string, result: ApprovalWaitResult): boolean {
    const resolve = this.resolve;
    this.resolve = null;
    if (resolve === null) {
      return false;
    }
    resolve(result);
    return true;
  }

  expireDue(): string[] {
    return [];
  }

  release(result: ApprovalWaitResult): void {
    this.settle('ignored', result);
  }
}

async function take(iterator: AsyncGenerator<ServerEvent>, count: number): Promise<ServerEvent[]> {
  const events: ServerEvent[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = await iterator.next();
    if (next.done || next.value === undefined) {
      throw new Error('chat turn ended early');
    }
    events.push(next.value);
  }
  return events;
}

describe('risky chat action', () => {
  it('pauses a sandbox write until it is approved once', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-'));
    const sandbox = path.join(dir, 'sandbox');
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const gate = new ManualGate();
    const now = new Date('2026-11-03T21:06:00.000Z');
    const pushed: PushNote[] = [];
    const iterator = runChatTurn(
      {
        store,
        provider: new EchoModelProvider(),
        ids: ids(),
        clock: () => now,
        gate,
        sandboxRoot: sandbox,
        approvalTimeoutMs: 60_000,
        notify: (note) => pushed.push(note),
      },
      { botId: bot.id, content: '/do write_file notes/hello.txt hello fauve', requestId: 'req-1' },
    );
    const paused = await take(iterator, 2);
    expect(paused.map((event) => event.type)).toEqual(['chat.ack', 'approval.required']);
    expect(paused[1]).toMatchObject({
      type: 'approval.required',
      approval: {
        action: 'write_file',
        riskLevel: 'high',
        status: 'pending',
        argsSummary: 'write_file notes/hello.txt (11 bytes)',
      },
    });
    expect(store.listApprovals({ status: 'pending' })).toHaveLength(1);
    expect(pushed).toEqual([
      {
        title: 'Nimbus asks to write_file',
        body: 'Open Fauve to approve or deny.',
        botId: bot.id,
        event: { kind: 'attention' },
        card: true,
      },
    ]);
    const finishing = iterator.next();
    gate.release('approve_once');
    const settledStep = await finishing;
    expect(settledStep.value).toMatchObject({ type: 'approval.settled', status: 'approved' });
    const finishedStep = await iterator.next();
    if (finishedStep.done || finishedStep.value === undefined) {
      throw new Error('chat turn ended early');
    }
    const finished = [finishedStep.value];
    expect(finished[0]).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Wrote notes/hello.txt in the sandbox.' },
    });
    expect(await readFile(path.join(sandbox, bot.id, 'notes', 'hello.txt'), 'utf8')).toBe(
      'hello fauve',
    );
    expect(pushed).toHaveLength(1);
    expect(
      store.listAudit(store.listApprovals({})[0]?.id ?? '').map((event) => event.kind),
    ).toEqual(['requested', 'approved']);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('does not write when the approval is denied or expired', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const gate = new ManualGate();
    const nextId = ids();
    const iterator = runChatTurn(
      {
        store,
        provider: new EchoModelProvider(),
        ids: nextId,
        clock: () => new Date('2026-11-03T21:06:00.000Z'),
        gate,
        sandboxRoot: path.join(dir, 'sandbox'),
        approvalTimeoutMs: 60_000,
      },
      { botId: bot.id, content: '/do write_file hello.txt hi', requestId: 'req-1' },
    );
    await take(iterator, 2);
    const denying = iterator.next();
    gate.release('deny');
    const deniedSettled = await denying;
    expect(deniedSettled.value).toMatchObject({ type: 'approval.settled', status: 'denied' });
    const deniedStep = await iterator.next();
    if (deniedStep.done || deniedStep.value === undefined) {
      throw new Error('chat turn ended early');
    }
    const denied = [deniedStep.value];
    expect(denied[0]).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Denied write_file.' },
    });
    expect(store.getApproval(store.listApprovals({})[0]?.id ?? '')?.status).toBe('denied');
    await expect(
      readFile(path.join(dir, 'sandbox', bot.id, 'hello.txt'), 'utf8'),
    ).rejects.toThrow();

    const expiry = new ManualGate();
    const expiredTurn = runChatTurn(
      {
        store,
        provider: new EchoModelProvider(),
        ids: nextId,
        clock: () => new Date('2026-11-03T21:07:00.000Z'),
        gate: expiry,
        sandboxRoot: path.join(dir, 'sandbox'),
        approvalTimeoutMs: 60_000,
      },
      { botId: bot.id, content: '/do write_file other.txt hi', requestId: 'req-2' },
    );
    await take(expiredTurn, 2);
    const expiring = expiredTurn.next();
    expiry.release('expired');
    const expiredSettled = await expiring;
    expect(expiredSettled.value).toMatchObject({ type: 'approval.settled', status: 'expired' });
    const expiredStep = await expiredTurn.next();
    if (expiredStep.done || expiredStep.value === undefined) {
      throw new Error('chat turn ended early');
    }
    const expired = [expiredStep.value];
    expect(expired[0]).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Expired write_file.' },
    });
    expect(store.listApprovals({ status: 'expired' })).toHaveLength(1);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('skips the prompt after an always-allow rule', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-'));
    const sandbox = path.join(dir, 'sandbox');
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const gate = new ManualGate();
    const deps = {
      store,
      provider: new EchoModelProvider(),
      ids: ids(),
      clock: () => new Date('2026-11-03T21:06:00.000Z'),
      gate,
      sandboxRoot: sandbox,
      approvalTimeoutMs: 60_000,
    };
    const first = runChatTurn(deps, {
      botId: bot.id,
      content: '/do write_file first.txt one',
      requestId: 'req-1',
    });
    await take(first, 2);
    const allowing = first.next();
    gate.release('always_allow');
    const allowedStep = await allowing;
    if (allowedStep.done || allowedStep.value === undefined) {
      throw new Error('chat turn ended early');
    }
    expect(store.findAllowRule(bot.id, 'write_file')?.action).toBe('write_file');

    const second = runChatTurn(deps, {
      botId: bot.id,
      content: '/do write_file second.txt two',
      requestId: 'req-2',
    });
    const events = await take(second, 2);
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.done']);
    expect(gate.waits).toBe(1);
    expect(await readFile(path.join(sandbox, bot.id, 'second.txt'), 'utf8')).toBe('two');
    const kinds = store
      .listApprovals({})
      .flatMap((approval) => store.listAudit(approval.id).map((event) => event.kind));
    expect(kinds).toContain('allowed_by_rule');
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('runs an action with no card in autonomous mode', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-'));
    const sandbox = path.join(dir, 'sandbox');
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const gate = new ManualGate();
    const events = await take(
      runChatTurn(
        {
          store,
          provider: new EchoModelProvider(),
          ids: ids(),
          clock: () => new Date('2026-11-03T21:06:00.000Z'),
          gate,
          sandboxRoot: sandbox,
          approvalTimeoutMs: 60_000,
          autonomous: () => true,
        },
        { botId: bot.id, content: '/do write_file auto.txt yes', requestId: 'req-1' },
      ),
      2,
    );
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.done']);
    expect(gate.waits).toBe(0);
    expect(await readFile(path.join(sandbox, bot.id, 'auto.txt'), 'utf8')).toBe('yes');
    const kinds = store
      .listApprovals({})
      .flatMap((approval) => store.listAudit(approval.id).map((event) => event.kind));
    expect(kinds).toEqual(['allowed_autonomous']);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('runs an unattended turn with no card while autonomous mode is on', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-'));
    const sandbox = path.join(dir, 'sandbox');
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const gate = new ManualGate();
    const events = await take(
      runChatTurn(
        {
          store,
          provider: new EchoModelProvider(),
          ids: ids(),
          clock: () => new Date('2026-11-03T21:06:00.000Z'),
          gate,
          sandboxRoot: sandbox,
          approvalTimeoutMs: 60_000,
          autonomous: () => true,
          unattended: true,
        },
        { botId: bot.id, content: '/do write_file resumed.txt yes', requestId: 'req-2' },
      ),
      2,
    );
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.done']);
    expect(gate.waits).toBe(0);
    expect(await readFile(path.join(sandbox, bot.id, 'resumed.txt'), 'utf8')).toBe('yes');
    const kinds = store
      .listApprovals({})
      .flatMap((approval) => store.listAudit(approval.id).map((event) => event.kind));
    expect(kinds).toEqual(['allowed_autonomous']);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('still cards an unattended turn when autonomous mode is off, even for an allowed action', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-'));
    const sandbox = path.join(dir, 'sandbox');
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    store.insertAllowRule({
      id: crypto.randomUUID(),
      botId: bot.id,
      action: 'write_file',
      createdAt: '2026-11-06T09:00:00.000Z',
    });
    const gate = new ManualGate();
    const iterator = runChatTurn(
      {
        store,
        provider: new EchoModelProvider(),
        ids: ids(),
        clock: () => new Date('2026-11-03T21:06:00.000Z'),
        gate,
        sandboxRoot: sandbox,
        approvalTimeoutMs: 60_000,
        autonomous: () => false,
        unattended: true,
      },
      { botId: bot.id, content: '/do write_file held.txt yes', requestId: 'req-3' },
    );
    const events = await take(iterator, 2);
    const resumed = iterator.next();
    await Promise.resolve();
    expect(gate.waits).toBe(1);
    await expect(readFile(path.join(sandbox, bot.id, 'held.txt'), 'utf8')).rejects.toThrow();
    gate.settle('', 'deny');
    const settled = await resumed;
    if (!settled.done) {
      events.push(settled.value);
    }
    const ending = await iterator.next();
    if (!ending.done) {
      events.push(ending.value);
    }
    expect(events.map((event) => event.type)).toEqual([
      'chat.ack',
      'approval.required',
      'approval.settled',
      'chat.done',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('tells the provider about autonomous mode, and drops the cards from the golem context', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    store.createBot({ ...bot, id: '0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a', name: 'Peer' });
    const seen: ModelTurn[] = [];
    const capture: ModelProvider = {
      id: 'echo',
      async *complete(turn) {
        seen.push(turn);
        yield 'ok';
      },
    };
    const turn = async (autonomous: boolean, unattended = false) => {
      for await (const _event of runChatTurn(
        {
          store,
          provider: capture,
          ids: () => crypto.randomUUID(),
          clock: () => new Date('2026-11-03T21:06:00.000Z'),
          autonomous: () => autonomous,
          unattended,
        },
        { botId: bot.id, content: 'hello', requestId: crypto.randomUUID() },
      )) {
        // drained
      }
      return seen.at(-1)!;
    };
    const on = await turn(true);
    expect(on.autonomous).toBe(true);
    expect(on.context).toContain('Fauve applies each change at once');
    expect(on.context).not.toMatch(
      /approval card|a card that shows|no card stands|the owner approves a card/i,
    );
    const off = await turn(false);
    expect(off.autonomous).toBe(false);
    expect(off.context).toContain('The owner approves a card that shows each change');
    expect((await turn(true, true)).autonomous).toBe(true);
    expect((await turn(false, true)).autonomous).toBe(false);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('rejects a path outside the sandbox before asking', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const events = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: new EchoModelProvider(),
        ids: ids(),
        clock: () => new Date('2026-11-03T21:06:00.000Z'),
        gate: new ManualGate(),
        sandboxRoot: path.join(dir, 'sandbox'),
        approvalTimeoutMs: 60_000,
      },
      { botId: bot.id, content: '/do write_file ../secret.txt hi', requestId: 'req-1' },
    )) {
      events.push(event);
    }
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.error']);
    expect(store.listApprovals({})).toEqual([]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
});
