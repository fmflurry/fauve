import { TestBed } from '@angular/core/testing';
import {
  Combobox,
  type ComboOption,
} from '@/modules/bots/presentation/combobox/combobox.component';

const many: ComboOption[] = Array.from({ length: 12 }, (_, index) => ({
  id: `m${index}`,
  label: `Model ${index}`,
  keywords: index === 3 ? 'kimi' : undefined,
}));

const text = (node: Element | null | undefined): string =>
  node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(Combobox);
  fixture.componentRef.setInput('name', 'Model');
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const picks: (string | null)[] = [];
  fixture.componentInstance.picked.subscribe((id) => picks.push(id));
  const options = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
  return { fixture, host, picks, options };
}

const key = (target: Element, name: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));

describe('Combobox', () => {
  it('accepts input before the first frame and restores the label on immediate dismissal', () => {
    const { fixture, host, options } = render({ options: many, searchable: true, value: 'm1' });
    const field = host.querySelector('input')!;
    field.focus();
    field.click();
    field.value += 'kimi';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(options().map(text)).toEqual(['Model 3']);
    key(field, 'Escape');
    fixture.detectChanges();
    field.click();
    expect(field.value).toBe('');
    key(field, 'Escape');
    expect(field.value).toBe('Model 1');
  });

  it('shows a few matches at a time, and typing narrows them by label or keyword', () => {
    const { fixture, host, options } = render({ options: many, searchable: true, value: 'm1' });
    const field = host.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(field.value).toBe('Model 1');
    expect(field.getAttribute('aria-expanded')).toBe('false');
    field.click();
    fixture.detectChanges();
    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(options()).toHaveLength(8);
    expect(text(host.querySelector('.list .note'))).toBe('4 more, keep typing');
    field.value = 'kimi';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(options().map(text)).toEqual(['Model 3']);
    field.value = 'nothing';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(text(host.querySelector('.list'))).toBe('No match.');
  });

  it('finds a word anywhere in the label, in any order and any accent, the best first', () => {
    const golems: ComboOption[] = [
      { id: null, label: 'No golem' },
      { id: 'g1', label: 'Fauve Dev' },
      { id: 'g2', label: 'Camille Durand' },
      { id: 'g3', label: 'Développeur' },
      { id: 'g4', label: 'Redevance' },
    ];
    const { fixture, host, options } = render({ options: golems, searchable: true, value: null });
    const field = host.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const search = (typed: string) => {
      field.value = typed;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      return options().map(text);
    };
    field.click();
    fixture.detectChanges();
    expect(search('dev')).toEqual(['Développeur', 'Fauve Dev', 'Redevance']);
    expect(search('fau dev')).toEqual(['Fauve Dev']);
    expect(search('DEV fauve')).toEqual(['Fauve Dev']);
    expect(search('durand')).toEqual(['Camille Durand']);
    expect(search('cam dur')).toEqual(['Camille Durand']);
  });

  it('keeps each section together under its heading while ranking the matches', () => {
    const models: ComboOption[] = [
      { id: 'a', label: 'Model big', section: 'Subscription' },
      { id: 'b', label: 'Big sub', section: 'Subscription' },
      { id: 'c', label: 'Big pay', section: 'Pay per use' },
    ];
    const { fixture, host, options } = render({ options: models, searchable: true, value: null });
    const field = host.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    field.click();
    field.value = 'big';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(options().map(text)).toEqual(['Big sub', 'Model big', 'Big pay']);
    expect([...host.querySelectorAll('.list .section')].map(text)).toEqual([
      'Subscription',
      'Pay per use',
    ]);
  });

  it('finds late top matches and counts all results across interleaved sections', () => {
    const models = [
      { id: 'first', label: 'My Dev', section: 'First' },
      ...Array.from({ length: 2000 }, (_, i) => ({
        id: String(i),
        label: 'Redevelopment ' + i,
        section: i % 2 ? 'Second' : 'Third',
      })),
      { id: 'last', label: 'Développeur', section: 'Third' },
    ];
    const { fixture, host, options, picks } = render({ options: models, searchable: true });
    const field = host.querySelector('input')!;
    field.focus();
    fixture.detectChanges();
    expect(options().slice(0, 3).map(text)).toEqual([
      'My Dev',
      'Redevelopment 0',
      'Redevelopment 2',
    ]);
    field.value = 'dev';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(options().map(text)).toEqual([
      'My Dev',
      'Développeur',
      'Redevelopment 0',
      'Redevelopment 2',
      'Redevelopment 4',
      'Redevelopment 6',
      'Redevelopment 8',
      'Redevelopment 10',
    ]);
    expect(text(host.querySelector('.note'))).toBe('1994 more, keep typing');
    options()[1].dispatchEvent(new MouseEvent('mousemove'));
    fixture.detectChanges();
    expect(field.getAttribute('aria-activedescendant')).toBe(options()[1].id);
    key(field, 'Enter');
    expect(picks).toEqual(['last']);
  });

  it('reuses search text while typing and replaces it when the catalog changes', () => {
    const keywords = vi.fn(() => 'Falcon');
    const { fixture, host, options } = render({
      options: [
        {
          id: 'a',
          label: 'One',
          get keywords() {
            return keywords();
          },
        },
      ],
      searchable: true,
    });
    const field = host.querySelector('input')!;
    field.focus();
    fixture.detectChanges();
    expect(keywords).not.toHaveBeenCalled();
    for (const word of ['f', 'fa', 'fal']) {
      field.value = word;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(options().map(text)).toEqual(['One']);
    }
    expect(keywords).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('options', [{ id: 'b', label: 'Fall' }]);
    fixture.detectChanges();
    expect(options().map(text)).toEqual(['Fall']);
  });

  it('moves with the arrow keys, picks with Enter, and closes with Escape', () => {
    const { fixture, host, picks, options } = render({
      options: many,
      searchable: true,
      value: 'm0',
    });
    const field = host.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    field.focus();
    fixture.detectChanges();
    key(field, 'ArrowDown');
    fixture.detectChanges();
    expect(field.getAttribute('aria-activedescendant')).toBe(options()[1]?.id);
    key(field, 'Enter');
    fixture.detectChanges();
    expect(picks).toEqual(['m1']);
    expect(options()).toHaveLength(0);
    key(field, 'ArrowDown');
    fixture.detectChanges();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    const outer: Event[] = [];
    host.parentElement?.addEventListener('keydown', (event) => outer.push(event));
    field.dispatchEvent(escape);
    fixture.detectChanges();
    expect(options()).toHaveLength(0);
    expect(outer).toHaveLength(0);
  });

  it('closes when focus leaves it, and stays open while focus moves inside it', () => {
    const { fixture, host, options } = render({ options: many, searchable: true });
    const field = host.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    field.click();
    fixture.detectChanges();
    const leave = (relatedTarget: EventTarget | null) =>
      field.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget }));
    leave(options()[0]!);
    fixture.detectChanges();
    expect(options()).toHaveLength(8);
    leave(null);
    fixture.detectChanges();
    expect(options()).toHaveLength(0);
    expect(field.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows a stored value missing from the options as its id', () => {
    const { host } = render({ options: many, value: 'gone' });
    expect(text(host.querySelector('button[role="combobox"]'))).toBe('gone');
  });

  it('as a select, toggles from a button and picks nothing when the value stays the same', () => {
    const choices: ComboOption[] = [
      { id: null, label: 'Default' },
      { id: 'low', label: 'Low' },
    ];
    const { fixture, host, picks, options } = render({ options: choices, value: null });
    const button = host.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
    expect(text(button)).toBe('Default');
    button.click();
    fixture.detectChanges();
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    options()[0]?.click();
    fixture.detectChanges();
    button.click();
    fixture.detectChanges();
    options()[1]?.click();
    expect(picks).toEqual(['low']);
  });

  it('keeps every choice keyboard-accessible when there is no search field', () => {
    const { fixture, host, options, picks } = render({ options: many, value: 'm0' });
    const button = host.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
    button.click();
    fixture.detectChanges();
    expect(options()).toHaveLength(many.length);
    expect(host.querySelector('.note')).toBeNull();
    key(button, 'ArrowUp');
    fixture.detectChanges();
    expect(button.getAttribute('aria-activedescendant')).toBe(options().at(-1)?.id);
    key(button, 'Enter');
    fixture.detectChanges();
    expect(picks).toEqual(['m11']);
  });

  it('when disabled, cannot be used and hides a list that was open', () => {
    const { fixture, host, options } = render({ options: many, value: 'm0' });
    const button = host.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
    button.click();
    fixture.detectChanges();
    expect(options()).toHaveLength(many.length);

    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
    expect(options()).toHaveLength(0);
    expect(button.getAttribute('aria-expanded')).toBe('false');

    fixture.componentRef.setInput('disabled', false);
    fixture.detectChanges();
    expect(options()).toHaveLength(0);

    const searchable = render({ options: many, value: 'm0', searchable: true, disabled: true });
    expect(
      searchable.host.querySelector<HTMLInputElement>('input[role="combobox"]')?.disabled,
    ).toBe(true);
  });
});
