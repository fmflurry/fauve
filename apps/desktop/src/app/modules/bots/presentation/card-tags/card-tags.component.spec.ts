import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { BoardCard } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { newCardDraft } from '@/modules/bots/core/rules/board-view';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { TagLights } from '@/modules/bots/presentation/card-tags/tag-lights.component';
import { TagPicker } from '@/modules/bots/presentation/card-tags/tag-picker.component';
import { TagSigil } from '@/modules/bots/presentation/card-tags/tag-sigil.component';
import { TagTray } from '@/modules/bots/presentation/card-tags/tag-tray.component';

function root(fixture: ComponentFixture<unknown>): HTMLElement {
  return fixture.nativeElement as HTMLElement;
}

function button(fixture: ComponentFixture<unknown>, label: string): HTMLButtonElement {
  const found = [...root(fixture).querySelectorAll('button')].find(
    (entry) => (entry.querySelector('fauve-tag-sigil') ?? entry).textContent?.trim() === label,
  );
  if (found === undefined) {
    throw new Error(`No button ${label}`);
  }
  return found;
}

function options(fixture: ComponentFixture<unknown>): HTMLElement[] {
  return [...root(fixture).querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
}

function names(fixture: ComponentFixture<unknown>): (string | undefined)[] {
  return options(fixture).map((entry) =>
    entry.querySelector('fauve-tag-sigil')?.textContent?.trim(),
  );
}

function option(fixture: ComponentFixture<unknown>, label: string): HTMLElement {
  const found = options(fixture)[names(fixture).indexOf(label)];
  if (found === undefined) {
    throw new Error(`No tag ${label}`);
  }
  return found;
}

function isLit(fixture: ComponentFixture<unknown>, label: string): boolean {
  return option(fixture, label).getAttribute('aria-selected') === 'true';
}

function press(fixture: ComponentFixture<unknown>, label: string): void {
  option(fixture, label).click();
  fixture.detectChanges();
}

function field(fixture: ComponentFixture<unknown>): HTMLInputElement {
  const found = root(fixture).querySelector<HTMLInputElement>('input[role="combobox"]');
  if (found === null) {
    throw new Error('no tag field');
  }
  return found;
}

function type(fixture: ComponentFixture<unknown>, value: string): void {
  field(fixture).value = value;
  field(fixture).dispatchEvent(new Event('input'));
  fixture.detectChanges();
}

function key(fixture: ComponentFixture<unknown>, name: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  field(fixture).dispatchEvent(event);
  fixture.detectChanges();
  return event;
}

/** The choice that a screen reader hears while the keyboard stays in the field. */
function active(fixture: ComponentFixture<unknown>): string | undefined {
  const id = field(fixture).getAttribute('aria-activedescendant');
  return names(fixture)[options(fixture).findIndex((entry) => entry.id === id)];
}

function note(fixture: ComponentFixture<unknown>): string | undefined {
  return root(fixture).querySelector('[role="status"]')?.textContent?.trim();
}

describe('TagSigil', () => {
  it('draws the sigil of the tag next to its name, and says what it means on hover', () => {
    const fixture = TestBed.createComponent(TagSigil);
    fixture.componentRef.setInput('tag', 'frozen');
    fixture.detectChanges();
    expect(root(fixture).textContent?.trim()).toBe('frozen');
    expect(root(fixture).querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(root(fixture).querySelector('path')?.getAttribute('d')).toBeTruthy();
    expect(root(fixture).title).toBe('On ice, not now');
    expect(root(fixture).style.getPropertyValue('--lit')).toBe('#86cfff');
  });
});

describe('TagTray', () => {
  function tray(tags: readonly string[], onBoard: readonly string[] = []) {
    const fixture = TestBed.createComponent(TagTray);
    fixture.componentRef.setInput('tags', tags);
    fixture.componentRef.setInput('onBoard', onBoard);
    fixture.componentInstance.changed.subscribe((next) => {
      fixture.componentRef.setInput('tags', next);
    });
    fixture.detectChanges();
    return { fixture, tags: () => fixture.componentInstance.tags() };
  }

  it('lights a tag and puts it out again', () => {
    const { fixture, tags } = tray([]);
    expect(note(fixture)).toBe('Up to 3 tags');
    press(fixture, 'ready');
    expect(tags()).toEqual(['ready']);
    expect(isLit(fixture, 'ready')).toBe(true);
    expect(note(fixture)).toBe('1 of 3');

    press(fixture, 'ready');
    expect(tags()).toEqual([]);
    expect(isLit(fixture, 'ready')).toBe(false);
  });

  it('takes the first tag found on Enter, without sending the form it sits in', () => {
    const { fixture, tags } = tray(['idea'], ['design']);
    type(fixture, 'des');
    expect(names(fixture)).toEqual(['design', 'des']);
    expect(active(fixture)).toBe('design');
    expect(key(fixture, 'Enter').defaultPrevented).toBe(true);
    expect(tags()).toEqual(['idea', 'design']);
    expect(field(fixture).value).toBe('');
    expect(names(fixture)).toHaveLength(6);
  });

  it('empties the field even when the keys came faster than a render', () => {
    const { fixture, tags } = tray([]);
    field(fixture).value = 'idea';
    field(fixture).dispatchEvent(new Event('input'));
    key(fixture, 'Enter');
    expect(tags()).toEqual(['idea']);
    expect(field(fixture).value).toBe('');
  });

  it('names a new tag, and says that it is one', () => {
    const { fixture, tags } = tray([]);
    type(fixture, ' Phone ');
    expect(names(fixture)).toEqual(['Phone']);
    expect(option(fixture, 'Phone').textContent).toContain('New tag');
    key(fixture, 'Enter');
    expect(tags()).toEqual(['Phone']);
  });

  it('goes over the tags with the arrow keys, and Enter lights or puts out the one it is on', () => {
    const { fixture, tags } = tray(['ready']);
    expect(active(fixture)).toBeUndefined();
    key(fixture, 'Enter');
    expect(tags()).toEqual(['ready']);
    key(fixture, 'ArrowDown');
    expect(active(fixture)).toBe('ready');
    key(fixture, 'Enter');
    expect(tags()).toEqual([]);
    key(fixture, 'ArrowUp');
    expect(active(fixture)).toBe('bug');
    key(fixture, 'Enter');
    expect(tags()).toEqual(['bug']);
  });

  it('never puts a tag out because its name was typed again', () => {
    const { fixture, tags } = tray(['idea']);
    type(fixture, 'IDEA');
    key(fixture, 'Enter');
    expect(tags()).toEqual(['idea']);
    expect(note(fixture)).toBe('This card already has that tag.');
    expect(field(fixture).value).toBe('IDEA');
    type(fixture, 'idea2');
    expect(note(fixture)).toBe('1 of 3');
  });

  it('leaves Enter to the keyboard of a script that is still composing', () => {
    const { fixture, tags } = tray([]);
    type(fixture, 'かん');
    field(fixture).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    );
    expect(tags()).toEqual([]);
  });

  it('drops what was typed on the first Escape, and lets the next one out', () => {
    const { fixture } = tray([]);
    let out = 0;
    root(fixture).addEventListener('keydown', () => (out += 1));
    type(fixture, 'des');
    key(fixture, 'Escape');
    expect([field(fixture).value, out]).toEqual(['', 0]);
    key(fixture, 'Escape');
    expect(out).toBe(1);
  });

  it('keeps a tag of the owner in the tray after it is put out', () => {
    const { fixture, tags } = tray(['phone']);
    press(fixture, 'phone');
    expect(tags()).toEqual([]);
    expect(isLit(fixture, 'phone')).toBe(false);
  });

  it('keeps each tag in its place, though the board no longer has one that was put out', () => {
    const { fixture, tags } = tray(['design'], ['design', 'phone']);
    const before = names(fixture);
    for (let step = before.indexOf('design'); step >= 0; step -= 1) {
      key(fixture, 'ArrowDown');
    }
    expect(active(fixture)).toBe('design');
    key(fixture, 'Enter');
    fixture.componentRef.setInput('onBoard', ['phone']);
    fixture.detectChanges();
    expect(names(fixture)).toEqual(before);
    expect(active(fixture)).toBe('design');
    key(fixture, 'Enter');
    expect(tags()).toEqual(['design']);
  });

  it('puts out the tag the arrow keys are on when only spaces were typed', () => {
    const { fixture, tags } = tray(['ready']);
    type(fixture, '  ');
    key(fixture, 'ArrowDown');
    key(fixture, 'Enter');
    expect(tags()).toEqual([]);
  });

  it('takes no fourth tag, but lets one of the three go', () => {
    const { fixture, tags } = tray(['ready', 'idea', 'phone']);
    const closed = (label: string) => option(fixture, label).getAttribute('aria-disabled');
    expect([closed('frozen'), closed('idea')]).toEqual(['true', 'false']);
    expect(note(fixture)).toBe('3 of 3, put one out to light another');
    press(fixture, 'frozen');
    expect(tags()).toEqual(['ready', 'idea', 'phone']);
    expect(note(fixture)).toBe('A card holds 3 tags at most.');
    press(fixture, 'idea');
    expect(tags()).toEqual(['ready', 'phone']);
  });

  it('only shows the tags when they cannot change', () => {
    const { fixture } = tray(['phone']);
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(root(fixture).textContent?.trim()).toBe('phone');
    expect(root(fixture).querySelector('input, button, [role]')).toBeNull();
    fixture.componentRef.setInput('tags', []);
    fixture.detectChanges();
    expect(root(fixture).textContent?.trim()).toBe('No tag');
  });
});

describe('TagPicker', () => {
  function picker(patch: Partial<BoardCard> = {}) {
    const opener = document.createElement('button');
    const stone = document.createElement('button');
    document.body.append(opener, stone);
    opener.focus();
    const fixture = TestBed.createComponent(TagPicker);
    document.body.append(root(fixture));
    fixture.componentRef.setInput('card', { ...newCardDraft('shop'), title: 'Schema', ...patch });
    fixture.componentRef.setInput('stone', stone);
    const changed: (readonly string[])[] = [];
    let closed = 0;
    fixture.componentInstance.changed.subscribe((tags) => {
      changed.push(tags);
      fixture.componentRef.setInput('card', {
        ...fixture.componentInstance.card(),
        tags: [...tags],
      });
    });
    fixture.componentInstance.closed.subscribe(() => (closed += 1));
    fixture.detectChanges();
    return { fixture, opener, stone, changed, closed: () => closed };
  }

  function dialog(fixture: ComponentFixture<unknown>): HTMLElement | null {
    return root(fixture).querySelector<HTMLElement>('[role="dialog"]');
  }

  it('is a dialog named after the card that tells what each known tag means', async () => {
    const { fixture } = picker({ tags: ['idea'] });
    await fixture.whenStable();
    const name = dialog(fixture)?.getAttribute('aria-labelledby') ?? '';
    expect(root(fixture).querySelector(`[id="${name}"]`)?.textContent?.trim()).toBe(
      'Tags of Schema',
    );
    expect(option(fixture, 'waiting').textContent).toContain('Something must come first');
    expect(document.activeElement).toBe(field(fixture));
  });

  it('gives each change at once, and stays for the next one', () => {
    const { fixture, changed, closed } = picker({ tags: ['idea'] });
    press(fixture, 'ready');
    type(fixture, 'design');
    key(fixture, 'Enter');
    press(fixture, 'idea');
    expect(changed).toEqual([
      ['idea', 'ready'],
      ['idea', 'ready', 'design'],
      ['ready', 'design'],
    ]);
    expect(closed()).toBe(0);
  });

  it('takes the tag still being typed with Done, and gives the keyboard back', () => {
    const { fixture, opener, changed, closed } = picker();
    type(fixture, 'design');
    button(fixture, 'Done').click();
    expect(changed).toEqual([['design']]);
    expect(closed()).toBe(1);
    expect(document.activeElement).toBe(opener);
  });

  it('stays open on Done when the typed tag cannot be added', () => {
    const { fixture, changed, closed } = picker({ tags: ['ready', 'idea', 'bug'] });
    type(fixture, 'design');
    button(fixture, 'Done').click();
    fixture.detectChanges();
    expect([changed, closed()]).toEqual([[], 0]);
    expect(note(fixture)).toBe('A card holds 3 tags at most.');
  });

  it('closes on Escape and from the dark, on the stone once its opener is gone', () => {
    const { fixture, opener, stone, changed, closed } = picker();
    opener.remove();
    key(fixture, 'Escape');
    expect(document.activeElement).toBe(stone);
    root(fixture).querySelector<HTMLElement>('.dark')?.click();
    expect(closed()).toBe(2);
    expect(changed).toEqual([]);
  });

  it('goes back to the stone when no button had the keyboard, as in Safari', () => {
    const stone = document.createElement('button');
    document.body.append(stone);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const fixture = TestBed.createComponent(TagPicker);
    document.body.append(root(fixture));
    fixture.componentRef.setInput('card', newCardDraft('shop'));
    fixture.componentRef.setInput('stone', stone);
    fixture.detectChanges();
    key(fixture, 'Escape');
    expect(document.activeElement).toBe(stone);
  });

  it('says why the gateway refused a change', () => {
    const { fixture } = picker();
    fixture.componentRef.setInput('problem', 'The card is running; stop it first');
    fixture.detectChanges();
    expect(dialog(fixture)?.querySelector('[role="alert"]')?.textContent).toBe(
      'The card is running; stop it first',
    );
  });

  it('keeps the light on the stone as it grows and moves, and stands beside it', async () => {
    const { fixture, stone } = picker();
    const light = () => {
      const { left, top, width, height } =
        root(fixture).querySelector<HTMLElement>('.lit')?.style ?? {};
      return [left, top, width, height];
    };
    const at = async (box: DOMRect) => {
      stone.getBoundingClientRect = () => box;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      fixture.detectChanges();
    };
    await at(new DOMRect(100, 200, 180, 90));
    expect(light()).toEqual(['100px', '200px', '180px', '90px']);
    const before = dialog(fixture)?.style.left;
    await at(new DOMRect(140, 120, 180, 130));
    expect(light()).toEqual(['140px', '120px', '180px', '130px']);
    expect(dialog(fixture)?.style.left).not.toBe(before);
  });

  it('is a sheet on a phone, with the keyboard away until the field is touched', async () => {
    TestBed.inject(SidebarState).phone.set(true);
    const { fixture } = picker();
    await fixture.whenStable();
    expect(document.activeElement).toBe(dialog(fixture));
    expect(dialog(fixture)?.classList.contains('placed')).toBe(false);
    expect(option(fixture, 'waiting').textContent).not.toContain('Something must come first');
    field(fixture).focus();
    type(fixture, 'design');
    key(fixture, 'Enter');
    expect(document.activeElement).toBe(dialog(fixture));
  });

  it('keeps Tab inside', () => {
    const { fixture } = picker();
    const tab = (shiftKey: boolean) =>
      dialog(fixture)?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true }),
      );
    field(fixture).focus();
    tab(false);
    expect(document.activeElement).toBe(button(fixture, 'Done'));
    tab(true);
    expect(document.activeElement).toBe(field(fixture));
  });
});

describe('TagLights', () => {
  it('calls one tag at a time, and lets it go when it is pressed again', () => {
    const fixture = TestBed.createComponent(TagLights);
    fixture.componentRef.setInput('tags', [
      { tag: 'Ready', cards: 2 },
      { tag: 'design', cards: 1 },
    ]);
    const picked: (string | null)[] = [];
    fixture.componentInstance.picked.subscribe((key) => {
      picked.push(key);
      fixture.componentRef.setInput('lit', key);
    });
    fixture.detectChanges();
    expect(root(fixture).getAttribute('role')).toBe('group');
    expect(root(fixture).getAttribute('aria-label')).toBe('Filter by tag');

    button(fixture, 'Ready').click();
    fixture.detectChanges();
    expect(button(fixture, 'Ready').getAttribute('aria-pressed')).toBe('true');
    expect(button(fixture, 'design').querySelector('.out')).not.toBeNull();
    button(fixture, 'design').click();
    fixture.detectChanges();
    button(fixture, 'design').click();
    expect(picked).toEqual(['ready', 'design', null]);
  });
});
