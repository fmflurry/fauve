import { describe, expect, it } from 'vitest';
import { overrideChildTargets, type TargetWire } from './browser-child-targets.js';

const override = { userAgent: 'Chrome', userAgentMetadata: { architecture: 'arm' } };

interface Sent {
  readonly method: string;
  readonly params: object;
}

function fakeSession(refuse: (method: string) => boolean = () => false): {
  wire: TargetWire;
  sent: Sent[];
  raise(method: string, params: unknown): void;
} {
  const sent: Sent[] = [];
  const listeners: ((method: string, params: unknown) => void)[] = [];
  return {
    sent,
    wire: {
      send: (method, params) => {
        sent.push({ method, params });
        return refuse(method)
          ? Promise.reject(new Error(`${method} wasn't found`))
          : Promise.resolve();
      },
      onEvent: (listener) => {
        listeners.push(listener);
      },
    },
    raise: (method, params) => {
      for (const listener of listeners) {
        listener(method, params);
      }
    },
  };
}

function relayed(sent: readonly Sent[], sessionId: string): { method: string; params: unknown }[] {
  return sent
    .filter((entry) => entry.method === 'Target.sendMessageToTarget')
    .map((entry) => entry.params as { sessionId: string; message: string })
    .filter((params) => params.sessionId === sessionId)
    .map((params) => JSON.parse(params.message) as { method: string; params: unknown });
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('overrideChildTargets', () => {
  it('holds new targets at their start', async () => {
    const session = fakeSession();
    await overrideChildTargets(session.wire, override);
    expect(session.sent).toEqual([
      {
        method: 'Target.setAutoAttach',
        params: { autoAttach: true, waitForDebuggerOnStart: true, flatten: false },
      },
    ]);
  });

  it('gives a new target the override, follows its own targets, then lets it run', async () => {
    const session = fakeSession();
    await overrideChildTargets(session.wire, override);
    session.raise('Target.attachedToTarget', { sessionId: 'frame' });
    await settle();
    const messages = relayed(session.sent, 'frame');
    expect(messages.map((message) => message.method)).toEqual([
      'Emulation.setUserAgentOverride',
      'Target.setAutoAttach',
      'Runtime.runIfWaitingForDebugger',
    ]);
    expect(messages[0]?.params).toEqual(override);
  });

  it('reaches a target inside a target through both sessions', async () => {
    const session = fakeSession();
    await overrideChildTargets(session.wire, override);
    session.raise('Target.attachedToTarget', { sessionId: 'outer' });
    await settle();
    session.raise('Target.receivedMessageFromTarget', {
      sessionId: 'outer',
      message: JSON.stringify({
        method: 'Target.attachedToTarget',
        params: { sessionId: 'inner' },
      }),
    });
    await settle();
    const toInner = relayed(session.sent, 'outer')
      .filter((message) => message.method === 'Target.sendMessageToTarget')
      .map((message) => message.params as { sessionId: string; message: string })
      .map((params) => ({
        sessionId: params.sessionId,
        ...(JSON.parse(params.message) as { method: string; params: unknown }),
      }));
    expect(toInner.map((message) => [message.sessionId, message.method])).toEqual([
      ['inner', 'Emulation.setUserAgentOverride'],
      ['inner', 'Target.setAutoAttach'],
      ['inner', 'Runtime.runIfWaitingForDebugger'],
    ]);
    expect(toInner[0]?.params).toEqual(override);
  });

  it('stops holding targets when it cannot reach one, so the frame does not hang', async () => {
    const session = fakeSession((method) => method === 'Target.sendMessageToTarget');
    await overrideChildTargets(session.wire, override);
    session.raise('Target.attachedToTarget', { sessionId: 'frame' });
    await settle();
    expect(session.sent.at(-1)).toEqual({
      method: 'Target.setAutoAttach',
      params: { autoAttach: false, waitForDebuggerOnStart: false, flatten: false },
    });
  });

  it('keeps holding targets when the one it cannot reach has already gone', async () => {
    const session = fakeSession((method) => method === 'Target.sendMessageToTarget');
    await overrideChildTargets(session.wire, override);
    session.raise('Target.attachedToTarget', { sessionId: 'frame' });
    session.raise('Target.detachedFromTarget', { sessionId: 'frame' });
    await settle();
    expect(session.sent.filter((entry) => entry.method === 'Target.setAutoAttach')).toEqual([
      {
        method: 'Target.setAutoAttach',
        params: { autoAttach: true, waitForDebuggerOnStart: true, flatten: false },
      },
    ]);
  });

  it('forgets a target that went away', async () => {
    const session = fakeSession();
    await overrideChildTargets(session.wire, override);
    session.raise('Target.attachedToTarget', { sessionId: 'outer' });
    await settle();
    session.raise('Target.detachedFromTarget', { sessionId: 'outer' });
    const before = session.sent.length;
    session.raise('Target.receivedMessageFromTarget', {
      sessionId: 'outer',
      message: JSON.stringify({
        method: 'Target.attachedToTarget',
        params: { sessionId: 'inner' },
      }),
    });
    await settle();
    expect(session.sent).toHaveLength(before);
  });

  it('ignores an answer and a message that is not JSON', async () => {
    const session = fakeSession();
    await overrideChildTargets(session.wire, override);
    session.raise('Target.attachedToTarget', { sessionId: 'frame' });
    await settle();
    const before = session.sent.length;
    session.raise('Target.receivedMessageFromTarget', { sessionId: 'frame', message: '{"id":1}' });
    session.raise('Target.receivedMessageFromTarget', { sessionId: 'frame', message: 'not json' });
    session.raise('Target.attachedToTarget', {});
    session.raise('Target.receivedMessageFromTarget', {
      sessionId: 'frame',
      message: '{"method":"Target.attachedToTarget"}',
    });
    await settle();
    expect(session.sent).toHaveLength(before);
  });
});
