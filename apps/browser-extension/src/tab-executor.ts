import { tabLimits, type TabAnswer, type TabResult, type TabTarget } from '@fauve/shared';
import { keyEvent } from './core/tab-keys';
import { tabHoldMs, type TabRunOrder, type TabRunReply } from './core/tab-messages';
import {
  interactiveSelector,
  pageHasText,
  pageLocate,
  pageSnapshot,
  pageViewport,
  snapshotText,
  type Located,
  type PageSnapshot,
} from './core/tab-page';
import {
  CommandError,
  errorText,
  result,
  runTabOrderWith,
  sleep,
  targetTab,
  waitForLoad,
  type RunOnTab,
  type WebTab,
} from './core/tab-run';

const idleDetachMs = 20_000;
const sendWaitMs = 20_000;

type Attached = { idle: ReturnType<typeof setTimeout> | undefined; world: number | null };

const attached = new Map<number, Attached>();

let holdUntil = 0;

export function holdTabs(now = Date.now()): void {
  holdUntil = Math.max(holdUntil, now + tabHoldMs);
}

export function installTabExecutor(): void {
  chrome.debugger.onDetach.addListener((source) => {
    if (source.tabId !== undefined) {
      forget(source.tabId);
    }
  });
  chrome.tabs.onRemoved.addListener(forget);
}

function forget(tabId: number): void {
  clearTimeout(attached.get(tabId)?.idle);
  attached.delete(tabId);
}

async function send(
  tabId: number,
  method: string,
  params?: object,
): Promise<Record<string, unknown>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new CommandError(
            'failed',
            'The tab did not answer in time. The action may have happened: read the page before you try again.',
          ),
        ),
      sendWaitMs,
    );
  });
  try {
    const answer: unknown = await Promise.race([
      chrome.debugger.sendCommand({ tabId }, method, params),
      silent,
    ]);
    return typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {};
  } catch (error) {
    if (error instanceof CommandError) {
      await letGo(tabId);
      throw error;
    }
    throw new CommandError('failed', `${method} failed: ${errorText(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

async function attach(tabId: number): Promise<Attached> {
  let entry = attached.get(tabId);
  if (entry === undefined) {
    await chrome.debugger.attach({ tabId }, '1.3').catch((error: unknown) => {
      throw new CommandError('failed', `Chrome could not attach to the tab: ${errorText(error)}`);
    });
    entry = { idle: undefined, world: null };
    attached.set(tabId, entry);
    await send(tabId, 'Page.enable');
    await send(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(
      () => undefined,
    );
  }
  clearTimeout(entry.idle);
  entry.idle = undefined;
  return entry;
}

function release(tabId: number): void {
  const entry = attached.get(tabId);
  if (entry === undefined) {
    return;
  }
  clearTimeout(entry.idle);
  const held = holdUntil - Date.now();
  entry.idle =
    held > 0
      ? setTimeout(() => release(tabId), held)
      : setTimeout(() => {
          if (holdUntil > Date.now()) {
            release(tabId);
          } else {
            void letGo(tabId);
          }
        }, idleDetachMs);
}

async function letGo(tabId: number): Promise<void> {
  forget(tabId);
  await chrome.debugger.detach({ tabId }).catch(() => undefined);
}

async function world(tabId: number, fresh: boolean): Promise<number> {
  const entry = await attach(tabId);
  if (!fresh && entry.world !== null) {
    return entry.world;
  }
  const tree = await send(tabId, 'Page.getFrameTree');
  const frameTree = tree['frameTree'] as { frame?: { id?: unknown } } | undefined;
  const frameId = frameTree?.frame?.id;
  if (typeof frameId !== 'string') {
    throw new CommandError('failed', 'The page has no frame yet.');
  }
  const created = await send(tabId, 'Page.createIsolatedWorld', { frameId, worldName: 'fauve' });
  const context = created['executionContextId'];
  if (typeof context !== 'number') {
    throw new CommandError('failed', 'Chrome did not make a script context for the page.');
  }
  entry.world = context;
  return context;
}

async function inPage<I, O>(tabId: number, script: (input: I) => O, input: I): Promise<O> {
  const evaluate = async (fresh: boolean) =>
    send(tabId, 'Runtime.evaluate', {
      expression: `(${script.toString()})(${JSON.stringify(input)})`,
      contextId: await world(tabId, fresh),
      returnByValue: true,
      awaitPromise: true,
    });
  const answer = await evaluate(false).catch(() => evaluate(true));
  const exception = answer['exceptionDetails'] as { text?: unknown } | undefined;
  if (exception !== undefined) {
    throw new CommandError(
      'failed',
      `The page script failed. ${typeof exception.text === 'string' ? exception.text : ''}`.trim(),
    );
  }
  const value = (answer['result'] as { value?: unknown } | undefined)?.value;
  if (typeof value !== 'object' || value === null) {
    throw new CommandError('failed', 'The page did not answer.');
  }
  return value as O;
}

async function locate(tabId: number, target: TabTarget, focus: boolean) {
  const found = await inPage<Parameters<typeof pageLocate>[0], Located>(tabId, pageLocate, {
    target,
    focus,
    interactive: interactiveSelector,
  });
  if (!found.found) {
    throw new CommandError('failed', found.reason);
  }
  return found;
}

async function pressKey(tabId: number, name: string): Promise<void> {
  const event = keyEvent(name);
  if (typeof event === 'string') {
    throw new CommandError('failed', event);
  }
  const base = {
    modifiers: event.modifiers,
    key: event.key,
    code: event.code,
    windowsVirtualKeyCode: event.windowsVirtualKeyCode,
  };
  await send(
    tabId,
    'Input.dispatchKeyEvent',
    event.text === undefined
      ? { ...base, type: 'rawKeyDown' }
      : { ...base, type: 'keyDown', text: event.text },
  );
  await send(tabId, 'Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

async function click(tabId: number, x: number, y: number): Promise<void> {
  await send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send(tabId, 'Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await send(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x,
    y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
}

async function screenshot(tab: WebTab): Promise<TabResult> {
  if (!tab.active) {
    await chrome.tabs.update(tab.id, { active: true });
  }
  await attach(tab.id);
  for (const step of [
    { quality: 70, scale: 1 },
    { quality: 50, scale: 1 },
    { quality: 50, scale: 0.6 },
    { quality: 40, scale: 0.4 },
  ]) {
    let params: object = { format: 'jpeg', quality: step.quality };
    if (step.scale !== 1) {
      const size = await inPage(tab.id, pageViewport, null);
      params = {
        ...params,
        clip: { x: 0, y: size.y, width: size.width, height: size.height, scale: step.scale },
      };
    }
    const answer = await send(tab.id, 'Page.captureScreenshot', params);
    const data = typeof answer['data'] === 'string' ? answer['data'] : '';
    if (data.length > 0 && data.length <= tabLimits.image) {
      const scaled = step.scale === 1 ? '' : `, scaled to ${Math.round(step.scale * 100)} %`;
      return result(
        `Screenshot of the visible page${scaled}.`,
        await chrome.tabs.get(tab.id),
        data,
      );
    }
  }
  throw new CommandError('failed', 'The screenshot is too large.');
}

const runOnTab: RunOnTab = async (command, origin, note) => {
  const tab = await targetTab(command.tabId, origin);
  const id = tab.id;
  try {
    switch (command.kind) {
      case 'navigate':
        await chrome.tabs.update(id, { url: command.url });
        break;
      case 'back':
        await chrome.tabs.goBack(id);
        break;
      case 'forward':
        await chrome.tabs.goForward(id);
        break;
      case 'reload':
        await chrome.tabs.reload(id);
        break;
      case 'close_tab':
        await letGo(id);
        await chrome.tabs.remove(id);
        return result('Closed the tab.', null);
      case 'snapshot': {
        const snapshot = await inPage<Parameters<typeof pageSnapshot>[0], PageSnapshot>(
          id,
          pageSnapshot,
          {
            text: tabLimits.snapshotText,
            elements: tabLimits.snapshotElements,
            interactive: interactiveSelector,
          },
        );
        return result(
          snapshotText(snapshot, tabLimits.resultText - 600),
          await chrome.tabs.get(id),
        );
      }
      case 'screenshot':
        return await screenshot(tab);
      case 'click': {
        const found = await locate(id, command.target, false);
        await click(id, found.x, found.y);
        const after = await waitForLoad(id);
        const moved = after.url !== tab.url ? ` The tab is now at ${after.url ?? ''}.` : '';
        return result(`Clicked ${found.label}.${moved}`, after);
      }
      case 'type': {
        const found = await locate(id, command.target, true);
        note.secretField = found.secret;
        if (command.text.length > 0) {
          await send(id, 'Input.insertText', { text: command.text });
        } else {
          await pressKey(id, 'Backspace');
        }
        if (command.submit) {
          await pressKey(id, 'Enter');
        }
        const after = command.submit ? await waitForLoad(id) : await chrome.tabs.get(id);
        return result(
          `Typed ${command.text.length} characters into ${found.label}${command.submit ? ' and pressed Enter' : ''}.`,
          after,
        );
      }
      case 'press':
        await attach(id);
        await pressKey(id, command.key);
        return result(`Pressed ${command.key}.`, await waitForLoad(id));
      case 'scroll': {
        const before = await inPage(id, pageViewport, null);
        await send(id, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: Math.round(before.width / 2),
          y: Math.round(before.height / 2),
          deltaX: command.dx,
          deltaY: command.dy,
        });
        await sleep(400);
        const after = await inPage(id, pageViewport, null);
        return result(
          `Scrolled to ${after.y} of ${Math.max(0, after.page - after.height)} px.`,
          await chrome.tabs.get(id),
        );
      }
      case 'wait_for': {
        if (command.text === undefined) {
          await sleep(command.ms ?? 0);
          return result(`Waited ${command.ms ?? 0} ms.`, await chrome.tabs.get(id));
        }
        const deadline = Date.now() + tabLimits.waitMs;
        for (;;) {
          if ((await inPage(id, pageHasText, command.text)).found) {
            return result(`The page shows "${command.text}".`, await chrome.tabs.get(id));
          }
          if (Date.now() > deadline) {
            throw new CommandError('failed', `The page did not show "${command.text}" in 30 s.`);
          }
          await sleep(250);
        }
      }
    }
    const after = await waitForLoad(id);
    return result(`The tab is at ${after.url ?? ''}. Title: ${after.title ?? ''}`, after);
  } finally {
    release(id);
  }
};

export async function runTabCommand(order: TabRunOrder): Promise<TabAnswer> {
  return (await runTabOrder(order)).answer;
}

export function runTabOrder(order: TabRunOrder): Promise<TabRunReply> {
  return runTabOrderWith(order, runOnTab, 'Chrome');
}
