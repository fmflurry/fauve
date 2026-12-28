import type { ChannelMessage } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  channelWorkers,
  stopConfirmation,
  stopRequestGolem,
  stopStep,
  stopTargetLive,
  type ChannelWorkerView,
} from '@/modules/bots/core/rules/channel-stop';

const at = '2026-12-03T10:00:00.000Z';

function row(id: string, botId: string, authorName: string, status: ChannelMessage['status']) {
  return {
    id,
    channelId: 'c1',
    seq: 1,
    authorKind: 'golem',
    botId,
    authorName,
    role: 'delegate',
    text: '',
    status,
    createdAt: at,
    updatedAt: at,
  } satisfies ChannelMessage;
}

const atlas: ChannelWorkerView = { id: 'g1', name: 'Atlas', role: 'bearer' };
const nova: ChannelWorkerView = { id: 'g2', name: 'Nova', role: 'delegate' };

describe('channel stop', () => {
  it('names the golems working, bearer first, from the golem list or their running row', () => {
    const workers = channelWorkers(
      {
        working: [
          { botId: 'g1', role: 'bearer' },
          { botId: 'g2', role: 'delegate' },
          { botId: 'gone', role: 'delegate' },
          { botId: 'ghost', role: 'delegate' },
        ],
        messages: [row('m1', 'gone', 'Old name', 'done'), row('m2', 'gone', 'Kiln', 'running')],
      },
      (id) => ({ g1: 'Atlas', g2: 'Nova' })[id] ?? null,
    );
    expect(workers).toEqual([
      atlas,
      nova,
      { id: 'gone', name: 'Kiln', role: 'delegate' },
      { id: 'ghost', name: 'Agent', role: 'delegate' },
    ]);
  });

  it('confirms the one golem working, and lists them when several work', () => {
    expect(stopStep([atlas])).toEqual({
      kind: 'confirm',
      target: { kind: 'golem', worker: atlas },
    });
    expect(stopStep([])).toEqual({ kind: 'confirm', target: { kind: 'turn' } });
    expect(stopStep([atlas, nova])).toEqual({ kind: 'choose', workers: [atlas, nova] });
  });

  it('says what each stop does before it is sent', () => {
    expect(stopConfirmation({ kind: 'golem', worker: nova }, 'Atlas')).toEqual({
      heading: 'Stop Nova?',
      body: "Only Nova's part stops; its words so far stay. Atlas is told you stopped it and goes on without it.",
      confirmLabel: 'Stop',
    });
    expect(stopConfirmation({ kind: 'golem', worker: atlas }, 'Atlas').body).toContain(
      'Atlas bears this channel, so its whole turn stops',
    );
    expect(stopConfirmation({ kind: 'turn' }, 'Atlas')).toMatchObject({
      heading: 'Stop every agent?',
      confirmLabel: 'Stop all',
    });
  });

  it('asks the gateway for one golem, or for the whole turn', () => {
    expect(stopRequestGolem({ kind: 'golem', worker: nova })).toBe('g2');
    expect(stopRequestGolem({ kind: 'golem', worker: atlas })).toBe('g1');
    expect(stopRequestGolem({ kind: 'turn' })).toBeUndefined();
  });

  it('keeps a confirmation only while its golem still works', () => {
    const working = [{ botId: 'g1', role: 'bearer' as const }];
    expect(stopTargetLive({ kind: 'golem', worker: atlas }, { running: true, working })).toBe(true);
    expect(stopTargetLive({ kind: 'golem', worker: nova }, { running: true, working })).toBe(false);
    expect(stopTargetLive({ kind: 'turn' }, { running: true, working: [] })).toBe(true);
    expect(stopTargetLive({ kind: 'turn' }, { running: false, working: [] })).toBe(false);
  });
});
