export interface TargetWire {
  send(method: string, params: object): Promise<unknown>;
  onEvent(listener: (method: string, params: unknown) => void): void;
}

const autoAttach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: false };
const noAutoAttach = { autoAttach: false, waitForDebuggerOnStart: false, flatten: false };

export async function overrideChildTargets(wire: TargetWire, override: object): Promise<void> {
  const children = new Map<string, (message: string) => void>();
  wire.onEvent((method, params) => {
    if (typeof params !== 'object' || params === null) {
      return;
    }
    const event = params as { readonly sessionId?: unknown; readonly message?: unknown };
    if (typeof event.sessionId !== 'string') {
      return;
    }
    const { sessionId } = event;
    if (method === 'Target.attachedToTarget') {
      const child = childWire(wire, sessionId, children);
      startChild(child, override).catch(() => {
        if (!children.has(sessionId)) {
          return undefined;
        }
        return wire.send('Target.setAutoAttach', noAutoAttach).catch(() => undefined);
      });
    } else if (method === 'Target.receivedMessageFromTarget') {
      children.get(sessionId)?.(String(event.message));
    } else if (method === 'Target.detachedFromTarget') {
      children.delete(sessionId);
    }
  });
  await wire.send('Target.setAutoAttach', autoAttach);
}

async function startChild(child: TargetWire, override: object): Promise<void> {
  await child.send('Emulation.setUserAgentOverride', override);
  await overrideChildTargets(child, override);
  await child.send('Runtime.runIfWaitingForDebugger', {});
}

function childWire(
  parent: TargetWire,
  sessionId: string,
  children: Map<string, (message: string) => void>,
): TargetWire {
  let lastId = 0;
  const listeners: ((method: string, params: unknown) => void)[] = [];
  children.set(sessionId, (message) => {
    const parsed = parseMessage(message);
    if (typeof parsed.method === 'string') {
      for (const listener of listeners) {
        listener(parsed.method, parsed.params);
      }
    }
  });
  return {
    send: (method, params) => {
      lastId += 1;
      return parent.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id: lastId, method, params }),
      });
    },
    onEvent: (listener) => {
      listeners.push(listener);
    },
  };
}

function parseMessage(message: string): { readonly method?: unknown; readonly params?: unknown } {
  try {
    const parsed: unknown = JSON.parse(message);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}
