import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { runChatTurn } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import { EchoModelProvider } from './echo-provider.js';
import { openBotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
};

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class ManualGate implements DecisionGate {
  private resolve: ((result: ApprovalWaitResult) => void) | null = null;

  wait(): Promise<ApprovalWaitResult> {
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
}

function ids(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
  };
}

describe('send_message', () => {
  it('pauses until the user approves, then posts the text', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-send-'));
    dirs.push(dir);
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const gate = new ManualGate();
    const iterator = runChatTurn(
      {
        store,
        provider: new EchoModelProvider(),
        ids: ids(),
        clock: () => new Date('2026-11-04T12:00:00.000Z'),
        gate,
        sandboxRoot: dir,
      },
      { botId: bot.id, content: '/do send_message ping', requestId: 'req-1' },
    );
    const ack = await iterator.next();
    const required = await iterator.next();
    expect(ack.value).toMatchObject({ type: 'chat.ack' });
    expect(required.value).toMatchObject({
      type: 'approval.required',
      approval: { action: 'send_message' },
    });
    const finishing = iterator.next();
    gate.settle('ignored', 'approve_once');
    const settled = await finishing;
    expect(settled.value).toMatchObject({ type: 'approval.settled', status: 'approved' });
    const done = await iterator.next();
    const event = done.value as ServerEvent;
    expect(event).toMatchObject({ type: 'chat.done' });
    if (event.type === 'chat.done') {
      expect(event.assistantMessage.content).toBe('Sent: ping');
    }
  });
});
