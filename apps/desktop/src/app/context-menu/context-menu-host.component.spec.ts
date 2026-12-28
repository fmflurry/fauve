import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ContextMenu } from '@/context-menu/context-menu';
import { ContextMenuHost } from '@/context-menu/context-menu-host.component';

function rightClick(target: Element): MouseEvent {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 40,
    clientY: 50,
  });
  target.dispatchEvent(event);
  return event;
}

function labels(fixture: ComponentFixture<ContextMenuHost>): string[] {
  fixture.detectChanges();
  const items = fixture.nativeElement.querySelectorAll('[role="menuitem"]') as NodeListOf<Element>;
  return Array.from(items, (item) => item.textContent?.trim() ?? '');
}

describe('ContextMenuHost', () => {
  let fixture: ComponentFixture<ContextMenuHost>;
  let area: HTMLElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(ContextMenuHost);
    fixture.detectChanges();
    area = document.createElement('div');
    document.body.append(area);
  });

  afterEach(() => {
    area.remove();
    window.getSelection()?.removeAllRanges();
  });

  it('blocks the browser menu and opens nothing on an empty area', () => {
    const event = rightClick(area);
    expect(event.defaultPrevented).toBe(true);
    expect(labels(fixture)).toEqual([]);
  });

  it('shows the items a view offered for that click and runs the chosen one', async () => {
    const menu = TestBed.inject(ContextMenu);
    const runs: string[] = [];
    area.addEventListener('contextmenu', (event) => {
      menu.offer(event, [
        { label: 'Open', run: () => void runs.push('open') },
        { label: 'Pin', run: () => void runs.push('pin') },
      ]);
    });
    rightClick(area);
    expect(labels(fixture)).toEqual(['Open', 'Pin']);

    const pin = fixture.nativeElement.querySelectorAll('[role="menuitem"]')[1] as HTMLElement;
    pin.click();
    await fixture.whenStable();
    expect(runs).toEqual(['pin']);
    expect(labels(fixture)).toEqual([]);
  });

  it('does not reuse an offer for a later click', () => {
    const menu = TestBed.inject(ContextMenu);
    const other = document.createElement('div');
    area.append(other);
    menu.offer(new MouseEvent('contextmenu'), [{ label: 'Stale', run: () => undefined }]);
    rightClick(other);
    expect(labels(fixture)).toEqual([]);
  });

  it('offers editing commands on a text field and hides copy on a password', () => {
    const input = document.createElement('input');
    input.value = 'hello';
    area.append(input);
    input.setSelectionRange(0, 5);
    rightClick(input);
    expect(labels(fixture)).toEqual(['Cut', 'Copy', 'Paste', 'Select all']);

    const secret = document.createElement('input');
    secret.type = 'password';
    secret.value = 'hunter2';
    area.append(secret);
    secret.setSelectionRange(0, 7);
    rightClick(secret);
    expect(labels(fixture)).toEqual(['Paste', 'Select all']);
  });

  it('offers copy on selected text', () => {
    area.textContent = 'some reply';
    const range = document.createRange();
    range.selectNodeContents(area);
    window.getSelection()?.addRange(range);
    rightClick(area);
    expect(labels(fixture)).toEqual(['Copy']);
  });

  it('pastes into the selection without going past maxlength', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: () => Promise.resolve('WORLD!!'), writeText: () => Promise.resolve() },
    });
    const input = document.createElement('input');
    input.maxLength = 8;
    input.value = 'hi there';
    const seen: string[] = [];
    input.addEventListener('input', () => seen.push(input.value));
    area.append(input);
    input.setSelectionRange(3, 8);
    rightClick(input);
    fixture.detectChanges();
    const items = fixture.nativeElement.querySelectorAll(
      '[role="menuitem"]',
    ) as NodeListOf<HTMLElement>;
    Array.from(items)
      .find((item) => item.textContent?.trim() === 'Paste')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(input.value).toBe('hi WORLD');
    expect(seen).toEqual(['hi WORLD']);
  });

  it('offers the editing commands in a writing box, which is not a form field', () => {
    const box = document.createElement('div');
    box.setAttribute('contenteditable', 'true');
    box.textContent = 'say ';
    area.append(box);
    const range = document.createRange();
    range.setStart(box.firstChild as Text, 4);
    range.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    rightClick(box);
    expect(labels(fixture)).toEqual(['Paste', 'Select all']);
  });

  it('pastes plain words into the writing box at the caret, within its cap', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: () => Promise.resolve('hello world'), writeText: () => Promise.resolve() },
    });
    const box = document.createElement('div');
    box.setAttribute('contenteditable', 'true');
    box.setAttribute('data-max-length', '10');
    box.textContent = 'say ';
    area.append(box);
    const seen: string[] = [];
    box.addEventListener('input', () => seen.push(box.textContent ?? ''));
    const range = document.createRange();
    range.setStart(box.firstChild as Text, 4);
    range.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    rightClick(box);
    fixture.detectChanges();
    const items = fixture.nativeElement.querySelectorAll(
      '[role="menuitem"]',
    ) as NodeListOf<HTMLElement>;
    Array.from(items)
      .find((item) => item.textContent?.trim() === 'Paste')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(box.textContent).toBe('say hello ');
    expect(seen).toEqual(['say hello ']);
  });

  it('copies a selection that runs past the writing box, and never cuts it', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: () => Promise.resolve(''),
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
    const box = document.createElement('div');
    box.setAttribute('contenteditable', 'true');
    box.textContent = 'inside words';
    const outside = document.createElement('p');
    outside.textContent = 'outside words';
    area.append(box, outside);
    const range = document.createRange();
    range.setStart(box.firstChild as Text, 7);
    range.setEnd(outside.firstChild as Text, 7);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    rightClick(box);
    expect(labels(fixture)).toEqual(['Copy', 'Paste', 'Select all']);
    const items = fixture.nativeElement.querySelectorAll(
      '[role="menuitem"]',
    ) as NodeListOf<HTMLElement>;
    Array.from(items)
      .find((item) => item.textContent?.trim() === 'Copy')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(written).toEqual(['wordsoutside']);
    expect(box.textContent).toBe('inside words');
    expect(outside.textContent).toBe('outside words');
  });

  it('copies a selection that entered the writing box from the page', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: () => Promise.resolve(''),
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
    const outside = document.createElement('p');
    outside.textContent = 'outside words';
    const box = document.createElement('div');
    box.setAttribute('contenteditable', 'true');
    box.textContent = 'inside words';
    area.append(outside, box);
    const range = document.createRange();
    range.setStart(outside.firstChild as Text, 8);
    range.setEnd(box.firstChild as Text, 6);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    rightClick(box);
    expect(labels(fixture)).toEqual(['Copy', 'Paste', 'Select all']);
    const items = fixture.nativeElement.querySelectorAll(
      '[role="menuitem"]',
    ) as NodeListOf<HTMLElement>;
    Array.from(items)
      .find((item) => item.textContent?.trim() === 'Copy')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(written).toEqual(['wordsinside']);
  });

  it('counts a card whole against the cap when words are pasted', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: () => Promise.resolve('zzz'), writeText: () => Promise.resolve() },
    });
    const box = document.createElement('div');
    box.setAttribute('contenteditable', 'true');
    box.setAttribute('data-max-length', '14');
    box.innerHTML =
      'ab<span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span>';
    area.append(box);
    const range = document.createRange();
    range.selectNodeContents(box);
    range.collapse(false);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    rightClick(box);
    fixture.detectChanges();
    const items = fixture.nativeElement.querySelectorAll(
      '[role="menuitem"]',
    ) as NodeListOf<HTMLElement>;
    Array.from(items)
      .find((item) => item.textContent?.trim() === 'Paste')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(box.textContent).toBe('ab@Bug Fixerzz');
  });

  it('cuts and copies the selected words of a writing box', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: () => Promise.resolve(''),
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
    const box = document.createElement('div');
    box.setAttribute('contenteditable', 'true');
    box.textContent = 'keep this';
    area.append(box);
    const range = document.createRange();
    range.setStart(box.firstChild as Text, 5);
    range.setEnd(box.firstChild as Text, 9);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    rightClick(box);
    expect(labels(fixture)).toEqual(['Cut', 'Copy', 'Paste', 'Select all']);
    const items = fixture.nativeElement.querySelectorAll(
      '[role="menuitem"]',
    ) as NodeListOf<HTMLElement>;
    Array.from(items)
      .find((item) => item.textContent?.trim() === 'Cut')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(written).toEqual(['this']);
    expect(box.textContent).toBe('keep ');
  });

  it('cuts a whole card when the selection ends inside its name', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: () => Promise.resolve(''),
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
    const box = document.createElement('div');
    box.setAttribute('contenteditable', 'true');
    box.innerHTML =
      'ask <span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span> now';
    area.append(box);
    const name = (box.querySelector('.golem-tag') as HTMLElement).firstChild as Text;
    const range = document.createRange();
    range.setStart(box.firstChild as Text, 2);
    range.setEnd(name, 4);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    rightClick(box);
    expect(labels(fixture)).toEqual(['Cut', 'Copy', 'Paste', 'Select all']);
    const items = fixture.nativeElement.querySelectorAll(
      '[role="menuitem"]',
    ) as NodeListOf<HTMLElement>;
    Array.from(items)
      .find((item) => item.textContent?.trim() === 'Cut')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(written).toEqual(['k @Bug Fixer']);
    expect(box.querySelector('.golem-tag')).toBeNull();
    expect(box.textContent).toBe('as now');
  });

  it('moves focus with Home and End', () => {
    const menu = TestBed.inject(ContextMenu);
    area.addEventListener('contextmenu', (event) => {
      menu.offer(event, [
        { label: 'Open', run: () => undefined },
        { label: 'Pin', run: () => undefined },
        { label: 'Set group', run: () => undefined },
      ]);
    });
    rightClick(area);
    fixture.detectChanges();
    const panel = fixture.nativeElement.querySelector('[role="menu"]') as HTMLElement;
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement?.textContent?.trim()).toBe('Set group');
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement?.textContent?.trim()).toBe('Open');
  });

  it('gives focus back to the field when a resize closes the menu', () => {
    const input = document.createElement('input');
    input.value = 'draft';
    area.append(input);
    input.focus();
    rightClick(input);
    fixture.detectChanges();
    const first = fixture.nativeElement.querySelector('[role="menuitem"]') as HTMLElement;
    first.focus();
    window.dispatchEvent(new Event('resize'));
    expect(labels(fixture)).toEqual([]);
    expect(document.activeElement).toBe(input);
  });

  it('anchors a keyboard-opened menu to the element', () => {
    const menu = TestBed.inject(ContextMenu);
    area.getBoundingClientRect = () => new DOMRect(120, 80, 100, 30);
    area.addEventListener('contextmenu', (event) => {
      menu.offer(event, [{ label: 'Open', run: () => undefined }]);
    });
    area.dispatchEvent(
      new PointerEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        pointerType: '',
        clientX: 5,
        clientY: 5,
      }),
    );
    fixture.detectChanges();
    const panel = fixture.nativeElement.querySelector('[role="menu"]') as HTMLElement;
    expect(panel.style.left).toBe('120px');
    expect(panel.style.top).toBe('110px');
  });

  it('closes on Escape', () => {
    const menu = TestBed.inject(ContextMenu);
    area.addEventListener('contextmenu', (event) => {
      menu.offer(event, [{ label: 'Open', run: () => undefined }]);
    });
    rightClick(area);
    expect(labels(fixture)).toEqual(['Open']);
    const panel = fixture.nativeElement.querySelector('[role="menu"]') as HTMLElement;
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(labels(fixture)).toEqual([]);
  });
});
