import { afterEach, describe, expect, it } from 'vitest';
import { keyEvent } from './tab-keys';
import {
  interactiveSelector,
  pageHasText,
  pageLocate,
  pageSnapshot,
  refAttribute,
  snapshotText,
} from './tab-page';

afterEach(() => {
  document.body.innerHTML = '';
  Reflect.deleteProperty(globalThis, '__fauveRefs');
});

const input = { text: 40_000, elements: 400, interactive: interactiveSelector };

describe('page snapshot', () => {
  it('lists interactive elements with refs and never reads a password', () => {
    document.title = 'Sign in';
    document.body.innerHTML = `
      <h1>Welcome back</h1>
      <label for="u">Email</label><input id="u" value="me@example.com">
      <input type="password" aria-label="Password" value="hunter2">
      <input autocomplete="cc-number" aria-label="Card" value="4111111111111111">
      <button>Continue</button>
      <a href="https://example.com/help">Help</a>
      <button style="display:none">Hidden</button>`;
    const snapshot = pageSnapshot(input);
    expect(snapshot.count).toBe(5);
    expect(snapshot.elements.split('\n')).toEqual([
      '[e1] input text "Email" value="me@example.com"',
      '[e2] input password "Password" (password field)',
      '[e3] input text "Card" (payment field)',
      '[e4] button "Continue"',
      '[e5] link "Help" -> https://example.com/help',
    ]);
    expect(snapshot.elements).not.toContain('hunter2');
    expect(snapshot.elements).not.toContain('4111');
    expect(snapshot.text).toContain('Welcome back');
    expect(snapshotText(snapshot, 64_000)).toContain('Interactive elements (5)');
  });

  it('caps the elements and the text', () => {
    document.body.innerHTML = `${'<button>b</button>'.repeat(10)}<p>${'x'.repeat(100)}</p>`;
    const snapshot = pageSnapshot({ ...input, text: 20, elements: 3 });
    expect(snapshot.count).toBe(3);
    expect(snapshot.text.length).toBe(21);
    expect(snapshotText(snapshot, 50).length).toBe(50);
  });
});

describe('page locate', () => {
  it('finds a ref in a new isolated world through the mark on the element', () => {
    document.body.innerHTML = '<input placeholder="Search"><button>Go now</button>';
    pageSnapshot(input);
    expect(document.querySelector('button')?.getAttribute(refAttribute)).toBe('e2');
    Reflect.deleteProperty(globalThis, '__fauveRefs');
    expect(
      pageLocate({ target: { ref: 'e2' }, focus: false, interactive: interactiveSelector }),
    ).toMatchObject({ found: true, label: 'button "Go now"' });
    document.body.insertAdjacentHTML('beforeend', '<button data-fauve-ref="e2">Fake</button>');
    expect(
      pageLocate({ target: { ref: 'e2' }, focus: false, interactive: interactiveSelector }),
    ).toMatchObject({ found: false });
    pageSnapshot(input);
    expect(document.querySelectorAll(`[${refAttribute}]`)).toHaveLength(3);
  });

  it('finds a ref from the last snapshot, a selector, or visible text', () => {
    document.body.innerHTML = '<input placeholder="Search"><button>Go now</button>';
    pageSnapshot(input);
    expect(
      pageLocate({ target: { ref: 'e2' }, focus: false, interactive: interactiveSelector }),
    ).toMatchObject({
      found: true,
      label: 'button "Go now"',
    });
    expect(
      pageLocate({ target: { css: 'input' }, focus: true, interactive: interactiveSelector }),
    ).toMatchObject({
      found: true,
    });
    expect(document.activeElement?.tagName).toBe('INPUT');
    expect(
      pageLocate({ target: { text: 'go' }, focus: false, interactive: interactiveSelector }),
    ).toMatchObject({
      found: true,
      label: 'button "Go now"',
    });
  });

  it('says what is wrong when nothing matches', () => {
    document.body.innerHTML = '<p>Nothing to click</p>';
    expect(
      pageLocate({ target: { ref: 'e9' }, focus: false, interactive: interactiveSelector }),
    ).toEqual({
      found: false,
      reason: 'No element has the ref e9 any more. Take a new snapshot.',
    });
    expect(
      pageLocate({ target: { css: '[[' }, focus: false, interactive: interactiveSelector }),
    ).toEqual({
      found: false,
      reason: 'The CSS selector is not valid.',
    });
  });

  it('sees text in the page', () => {
    document.body.innerHTML = '<p>Order confirmed</p>';
    expect(pageHasText('order CONFIRMED')).toEqual({ found: true });
    expect(pageHasText('refunded')).toEqual({ found: false });
  });
});

describe('keys', () => {
  it('maps named keys, characters, and shortcuts', () => {
    expect(keyEvent('Enter')).toEqual({
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      modifiers: 0,
      text: '\r',
    });
    expect(keyEvent('Control+a')).toEqual({
      key: 'a',
      code: 'KeyA',
      windowsVirtualKeyCode: 65,
      modifiers: 2,
      text: undefined,
    });
    expect(keyEvent('Shift+Tab')).toMatchObject({ code: 'Tab', modifiers: 8 });
    expect(keyEvent('7')).toMatchObject({ code: 'Digit7', text: '7' });
    expect(keyEvent('Hyper+a')).toBe('Unknown modifier: Hyper.');
    expect(keyEvent('F13x')).toBe('Unknown key: F13x.');
  });
});
