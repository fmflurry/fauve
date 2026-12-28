import { beforeEach, describe, expect, it } from 'vitest';
import { golemPageAct, golemPageMute, golemPageRead, type GolemAction } from './golem-page';

async function inPage(action: GolemAction) {
  const source = (0, eval)(`(${golemPageAct.toString()})`) as typeof golemPageAct;
  return source(structuredClone(action));
}

type Seen = { type: string; key?: string; inputType?: string; data?: string | null; value: string };

function record(element: HTMLElement): Seen[] {
  const seen: Seen[] = [];
  const value = () =>
    element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
      ? element.value
      : (element.textContent ?? '');
  for (const type of ['keydown', 'keypress', 'beforeinput', 'input', 'keyup', 'change']) {
    element.addEventListener(type, (event) => {
      seen.push({
        type,
        ...(event instanceof KeyboardEvent ? { key: event.key } : {}),
        ...(event instanceof InputEvent ? { inputType: event.inputType, data: event.data } : {}),
        value: value(),
      });
    });
  }
  return seen;
}

const typing = (selector: string, text: string): GolemAction => ({
  kind: 'type',
  selector,
  text,
  waitMs: 0,
  delay: [0, 0],
});

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('golem typing, key by key (ADR 0242)', () => {
  it('sends keydown, keypress, beforeinput, input, and keyup for every character', async () => {
    document.body.innerHTML = '<form><input id="email" type="email" name="email"></form>';
    const input = document.querySelector<HTMLInputElement>('#email');
    if (input === null) {
      throw new Error('no input');
    }
    const seen = record(input);
    const acted = await inPage(typing('#email', 'a@B1'));
    expect(acted).toEqual({ done: true, label: 'input "email"', keys: 4 });
    expect(input.value).toBe('a@B1');
    const keyEvents = seen.filter((event) => event.type !== 'change');
    expect(keyEvents.map((event) => event.type)).toEqual(
      Array.from({ length: 4 }, () => [
        'keydown',
        'keypress',
        'beforeinput',
        'input',
        'keyup',
      ]).flat(),
    );
    expect(keyEvents.filter((event) => event.type === 'input').map((event) => event.value)).toEqual(
      ['a', 'a@', 'a@B', 'a@B1'],
    );
    expect(keyEvents.filter((event) => event.type === 'keydown').map((event) => event.key)).toEqual(
      ['a', '@', 'B', '1'],
    );
    expect(keyEvents.find((event) => event.type === 'beforeinput')).toMatchObject({
      inputType: 'insertText',
      data: 'a',
    });
    expect(seen.at(-1)?.type).toBe('change');
    expect(document.activeElement).toBe(input);
  });

  it('replaces what the field held, as fill() does, with one Backspace first', async () => {
    document.body.innerHTML = '<input id="q" value="old text">';
    const input = document.querySelector<HTMLInputElement>('#q');
    if (input === null) {
      throw new Error('no input');
    }
    const seen = record(input);
    await inPage(typing('#q', 'new'));
    expect(input.value).toBe('new');
    expect(seen.slice(0, 5).map((event) => event.type)).toEqual([
      'keydown',
      'beforeinput',
      'input',
      'keyup',
      'keydown',
    ]);
    expect(seen[0]?.key).toBe('Backspace');
    expect(seen[2]).toMatchObject({ inputType: 'deleteContentBackward', value: '' });
  });

  it('reaches a framework that wraps the value setter, as React does', async () => {
    document.body.innerHTML = '<input id="name">';
    const input = document.querySelector<HTMLInputElement>('#name');
    if (input === null) {
      throw new Error('no input');
    }
    let tracked = '';
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() {
        return Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.get?.call(
          this,
        ) as string;
      },
      set(next: string) {
        tracked = next;
      },
    });
    const changes: string[] = [];
    input.addEventListener('input', () => changes.push(input.value));
    await inPage(typing('#name', 'Ana'));
    expect(changes).toEqual(['A', 'An', 'Ana']);
    expect(tracked).toBe('');
  });

  it('a page that cancels a key stops that character only', async () => {
    document.body.innerHTML = '<input id="pin">';
    const input = document.querySelector<HTMLInputElement>('#pin');
    if (input === null) {
      throw new Error('no input');
    }
    input.addEventListener('keydown', (event) => {
      if (!/^[0-9]$/.test(event.key)) {
        event.preventDefault();
      }
    });
    await inPage(typing('#pin', '1a2'));
    expect(input.value).toBe('12');
  });

  it('types a line break into a textarea and none into a single-line field', async () => {
    document.body.innerHTML = '<textarea id="t"></textarea><input id="i">';
    await inPage(typing('#t', 'a\nb'));
    await inPage(typing('#i', 'a\nb'));
    expect(document.querySelector<HTMLTextAreaElement>('#t')?.value).toBe('a\nb');
    expect(document.querySelector<HTMLInputElement>('#i')?.value).toBe('ab');
  });

  it('refuses an element that is not a text field, and one that never comes', async () => {
    document.body.innerHTML = '<button id="b">Go</button><input id="ro" readonly>';
    expect(await inPage(typing('#b', 'x'))).toEqual({
      done: false,
      reason: 'button "Go" is not a text field.',
    });
    expect(await inPage(typing('#ro', 'x'))).toMatchObject({ done: false });
    expect(await inPage(typing('#missing', 'x'))).toEqual({
      done: false,
      reason: 'Nothing on the page matches #missing.',
    });
  });

  it('waits for a field the page adds later', async () => {
    setTimeout(() => {
      document.body.innerHTML = '<input id="late">';
    }, 150);
    const acted = await inPage({ ...typing('#late', 'ok'), waitMs: 2_000 });
    expect(acted).toMatchObject({ done: true, keys: 2 });
    expect(document.querySelector<HTMLInputElement>('#late')?.value).toBe('ok');
  });
});

describe('golem click', () => {
  it('moves the pointer in and presses before the click, on a text selector', async () => {
    document.body.innerHTML =
      '<div><span>Intro</span><button id="go"><span>Continuer</span></button></div>';
    const button = document.querySelector('#go');
    const seen: string[] = [];
    for (const type of [
      'pointerover',
      'mouseover',
      'pointermove',
      'mousemove',
      'pointerdown',
      'mousedown',
      'pointerup',
      'mouseup',
      'click',
    ]) {
      button?.addEventListener(type, () => seen.push(type));
    }
    const acted = await inPage({ kind: 'click', selector: 'text=Continuer', waitMs: 0 });
    expect(acted).toMatchObject({ done: true });
    expect(seen).toEqual([
      'pointerover',
      'mouseover',
      'pointermove',
      'mousemove',
      'pointerdown',
      'mousedown',
      'pointerup',
      'mouseup',
      'click',
    ]);
  });

  it('reads :has-text and a bare text the way Playwright does', async () => {
    document.body.innerHTML = '<a href="#a">Home</a><button class="cta">Buy now</button>';
    const clicks: string[] = [];
    document.body.addEventListener('click', (event) =>
      clicks.push((event.target as Element).tagName),
    );
    await inPage({ kind: 'click', selector: 'button:has-text("buy")', waitMs: 0 });
    await inPage({ kind: 'click', selector: 'Home', waitMs: 0 });
    expect(clicks).toEqual(['BUTTON', 'A']);
  });
});

describe('golem page read and mute', () => {
  it('reads the address, title, and text, cut to the limit', () => {
    document.title = 'Shop';
    document.body.innerHTML = '<p>Hello world</p>';
    const read = (0, eval)(`(${golemPageRead.toString()})`) as typeof golemPageRead;
    expect(read(5)).toMatchObject({ title: 'Shop', text: 'Hello' });
  });

  it('pauses and mutes every video and audio of the page', () => {
    document.body.innerHTML = '<video autoplay></video><audio autoplay></audio>';
    const mute = (0, eval)(`(${golemPageMute.toString()})`) as typeof golemPageMute;
    expect(mute()).toEqual({ muted: 2 });
    for (const media of document.querySelectorAll<HTMLMediaElement>('audio, video')) {
      expect(media.muted).toBe(true);
      expect(media.autoplay).toBe(false);
    }
  });
});
