import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { companionManners, stoneKinds, type Bot, type BotAppearance } from '@fauve/shared';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CompanionUseCase } from '@/modules/bots/application/use-cases/companion.use-case';
import {
  CompanionForge,
  type Forged,
} from '@/modules/bots/presentation/companion/companion-forge.component';
import { firstLook, randomLook } from '@/modules/bots/presentation/companion/forge-choices';

const chef = { id: 'chef', name: 'Chef' } as Bot;

describe('CompanionForge', () => {
  let fixture: ComponentFixture<CompanionForge>;
  let looks: BotAppearance[];
  let forged: Forged[];
  let closed: number;

  function raise(inputs: Record<string, unknown> = {}): void {
    fixture = TestBed.createComponent(CompanionForge);
    looks = [];
    forged = [];
    closed = 0;
    fixture.componentRef.setInput('look', firstLook());
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.componentInstance.look.subscribe((look) => {
      looks.push(look);
      fixture.componentRef.setInput('look', look);
    });
    fixture.componentInstance.forged.subscribe((made) => forged.push(made));
    fixture.componentInstance.closed.subscribe(() => (closed += 1));
    fixture.detectChanges();
  }

  const host = (): HTMLElement => fixture.nativeElement as HTMLElement;
  function button(label: string): HTMLButtonElement {
    const found = [...host().querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === label || entry.getAttribute('aria-label') === label,
    );
    if (found === undefined) throw new Error(`no button ${label}`);
    return found;
  }
  function press(label: string): void {
    button(label).click();
    fixture.detectChanges();
  }
  function type(label: string, text: string): void {
    const field = host().querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
    if (field === null) throw new Error(`no field ${label}`);
    field.value = text;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  beforeEach(() => localStorage.clear());

  it('starts with the lynx and selects each animal with a distinct palette', () => {
    raise();
    expect(button('Lynx').getAttribute('aria-pressed')).toBe('true');
    for (const cat of [
      'Cheetah',
      'Lynx',
      'Black panther',
      'Tiger',
      'Lion',
      'Snow leopard',
      'Caracal',
      'Le Fat Chaton',
      'Puma',
    ])
      press(cat);
    expect(new Set(looks.map((item) => item.species)).size).toBe(9);
    expect(looks.at(-1)).toMatchObject({ species: 'puma', eyes: '#bb97ff' });
    press('Peak');
    expect(looks.at(-1)?.species).toBe('puma');
    press('Classic mascot');
    expect(looks.at(-1)?.species).toBeUndefined();
  });

  it('mixes traits without losing the cat, and restores a fresh copy of the preset', () => {
    raise();
    press('Le Fat Chaton');
    expect(host().querySelectorAll('.options svg.feline')).toHaveLength(6);
    const original = looks.at(-1);
    expect(original).toMatchObject({
      species: 'fat-chaton',
      shape: 'chunky',
      sculpt: { sigil: 'heart' },
    });
    press('Tall');
    for (const [label, value] of [
      ['Ears', 'Lynx tufts'],
      ['Tail', 'Bobtail'],
      ['Cheeks', 'Mane'],
      ['Coat pattern', 'Spots'],
    ] as const) {
      press(label);
      const options = [...host().querySelectorAll<HTMLElement>('[role="option"]')];
      if (label === 'Coat pattern') expect(options).toHaveLength(9);
      const choice = options.find((opt) => opt.textContent?.trim() === value);
      expect(choice).toBeDefined();
      choice!.click();
      fixture.detectChanges();
      expect(button(label).textContent?.trim()).toBe(value);
    }
    const picker = host().querySelector<HTMLInputElement>('input[type=color]')!;
    picker.value = '#7f34b2';
    picker.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(looks.at(-1)).toMatchObject({
      species: 'fat-chaton',
      color: '#7f34b2',
      shape: 'tall',
      traits: { ears: 'tufted', tail: 'bob', ruff: 'mane', coat: 'spots' },
    });
    press('Restore preset');
    expect(looks.at(-1)).toEqual(original);
    press('Lynx');
    expect(looks.at(-1)).toEqual(firstLook());
  });
  it('changes one thing of the golem at a time', () => {
    raise();
    press('Peak');
    expect(looks.at(-1)).toEqual({ ...firstLook(), shape: 'peak' });
    press('Stone');
    press('Obsidian');
    expect(looks.at(-1)?.sculpt?.stone).toBe('obsidian');
    press('Light');
    press('Bolt');
    press('Embers');
    expect(looks.at(-1)).toMatchObject({
      shape: 'peak',
      sculpt: { stone: 'obsidian', sigil: 'bolt', aura: 'embers' },
    });
    expect(button('Bolt').getAttribute('aria-pressed')).toBe('true');
  });

  it('takes a color that suits the golem, or the one the owner mixes', () => {
    raise();
    press('Stone');
    const tint = (): string | undefined =>
      host().querySelector('fauve-companion-tones legend b')?.textContent?.trim();
    press('Tint: Slate');
    expect(looks.at(-1)?.color).toBe('#7f8a8c');
    expect(tint()).toBe('Slate');
    expect(host().querySelector('[aria-label="Tint hue"]')).toBeNull();
    press('Tint: mix your own');
    type('Tint hue', '0');
    const red = looks.at(-1)?.color;
    type('Tint shade', '100');
    expect(looks.at(-1)?.color).not.toBe(red);
    expect(looks.at(-1)?.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(looks.at(-1)?.moss).toBe(firstLook().moss);
    expect(tint()).toBe('Your own');
  });

  it('asks one question per step, and says which part of the golem is at work', async () => {
    raise();
    await fixture.whenStable();
    const title = host().querySelector('h1');
    expect(title?.textContent).toBe('What shape is it?');
    expect(document.activeElement).toBe(title);
    const worked: string[] = [];
    fixture.componentInstance.worked.subscribe((step) => worked.push(step));
    press('Light');
    press('Next');
    await fixture.whenStable();
    expect(title?.textContent).toBe('Who is it?');
    expect(document.activeElement).toBe(title);
    press('Back');
    expect(worked).toEqual(['light', 'soul', 'light']);
  });

  it('wakes a golem once it has a name, taking over from the one that leads', () => {
    raise({ candidate: chef });
    press('Soul');
    expect(button('Wake it').disabled).toBe(true);
    type('Name', '  Moss ');
    press(companionManners[0].name);
    press('Wake Moss');
    expect(forged).toEqual([
      { name: 'Moss', manner: companionManners[0].text, botId: 'chef', crew: false },
    ]);
  });

  it('starts fresh and alone when asked to', () => {
    raise({ candidate: chef });
    press('Soul');
    for (const box of host().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      if (box.checked) box.click();
    }
    type('Name', 'Pip');
    press('Wake Pip');
    expect(forged).toEqual([{ name: 'Pip', manner: null, botId: null, crew: false }]);
  });

  it('changes the golem that exists, without asking for a crew again', () => {
    raise({ golem: { ...chef, name: 'Moss' }, manner: 'Calm.', candidate: chef });
    const change = { name: 'Moss', manner: 'Calm.', botId: 'chef', crew: false };
    press('Save');
    press('Soul');
    expect(host().querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    press('Save');
    expect(forged).toEqual([change, change]);
    press('Cancel');
    expect(closed).toBe(1);
  });

  it('shows placeholders and identifies the pending action until a save or delete settles', () => {
    const preset = { id: 'a', label: 'Dawn', name: 'Chef', manner: null, appearance: firstLook() };
    const load = new Subject<(typeof preset)[]>();
    const save = new Subject<(typeof preset)[]>();
    const remove = new Subject<(typeof preset)[]>();
    const port = { presets: () => load, savePreset: vi.fn(() => save), deletePreset: () => remove };
    TestBed.configureTestingModule({
      providers: [{ provide: CompanionUseCase, useValue: { port } }],
    });
    raise({ golem: chef });
    press('Presets');
    expect(host().querySelectorAll('.placeholder')).toHaveLength(2);
    load.next([]);
    load.complete();
    fixture.detectChanges();
    expect(host().querySelector('.placeholder')).toBeNull();
    type('Preset name', 'Dawn');
    press('Save preset');
    expect(button('Saving…').disabled).toBe(true);
    press('Saving…');
    expect(port.savePreset).toHaveBeenCalledTimes(1);
    save.next([preset]);
    save.complete();
    fixture.detectChanges();
    press('Delete Dawn');
    press('Delete');
    expect(host().textContent).toContain('Updating…');
    remove.error(new Error('Offline'));
    fixture.detectChanges();
    expect(host().textContent).not.toContain('Updating…');
    expect(host().querySelector('[role=alert]')?.textContent).toContain('Offline');
    expect(button('Delete Dawn').disabled).toBe(false);
  });

  it('previews a preset without changing the golem until Apply, and saves a separate copy', () => {
    const look = randomLook(() => 0.9);
    const preset = {
      id: 'a',
      label: 'Dawn',
      name: 'Jeff',
      manner: 'Say it gently.',
      appearance: look,
    };
    const savePreset = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('Already taken')))
      .mockReturnValueOnce(of([{ ...preset, id: 'b', label: 'Dusk' }, preset]));
    const deletePreset = vi.fn(() => of([preset]));
    const port = { presets: () => of([preset]), savePreset, deletePreset };
    TestBed.configureTestingModule({
      providers: [{ provide: CompanionUseCase, useValue: { port } }],
    });
    raise({ golem: chef, manner: 'Calm.' });
    press('Presets');
    host().querySelector<HTMLButtonElement>('.preview')?.click();
    fixture.detectChanges();
    expect(looks.at(-1)).toEqual(look);
    expect(host().querySelector('.preview')?.getAttribute('aria-pressed')).toBe('true');
    press('Soul');
    expect(host().querySelector<HTMLInputElement>('[aria-label="Name"]')?.value).toBe('Jeff');
    expect(host().querySelector('textarea')?.value).toBe('Say it gently.');
    type('Manner, in your own words', '');
    press('Presets');
    expect(host().querySelector('.preview')?.getAttribute('aria-pressed')).toBe('false');
    type('Preset name', 'Dawn');
    press('Save preset');
    expect(host().querySelector('[role="alert"]')?.textContent).toContain('Already taken');
    type('Preset name', ' Dusk ');
    press('Save preset');
    expect(savePreset).toHaveBeenLastCalledWith({
      label: 'Dusk',
      name: 'Jeff',
      manner: null,
      appearance: look,
    });
    press('Delete Dusk');
    press('Keep');
    expect(deletePreset).not.toHaveBeenCalled();
    press('Delete Dusk');
    press('Delete');
    expect(deletePreset).toHaveBeenCalledWith('b');
    expect(forged).toEqual([]);
    press('Apply');
    expect(forged).toEqual([{ name: 'Jeff', manner: null, botId: 'chef', crew: false }]);
  });

  it('still asks about the crew before waking a golem from a preset', () => {
    const preset = {
      id: 'a',
      label: 'Morning',
      name: 'Jeff',
      manner: null,
      appearance: firstLook(),
    };
    const port = { presets: () => of([preset]) };
    TestBed.configureTestingModule({
      providers: [{ provide: CompanionUseCase, useValue: { port } }],
    });
    raise({ candidate: chef });
    press('Presets');
    host().querySelector<HTMLButtonElement>('.preview')?.click();
    fixture.detectChanges();
    press('Next');
    expect(forged).toEqual([]);
    expect(host().querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    const crew = host().querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]!;
    expect(crew.checked).toBe(false);
    crew.click();
    press('Wake Jeff');
    expect(forged).toEqual([{ name: 'Jeff', manner: null, botId: 'chef', crew: true }]);
  });

  it('walks through the steps and back out', () => {
    raise();
    press('Next');
    expect(host().querySelector('[aria-current="step"]')?.textContent?.trim()).toBe('Stone');
    press('Back');
    press('Cancel');
    expect(closed).toBe(1);
  });

  it('says why the golem did not wake', () => {
    raise({ error: 'The name is taken' });
    expect(host().querySelector('[role="alert"]')?.textContent).toContain('The name is taken');
  });
});

describe('randomLook', () => {
  it('stays within what the forge offers', () => {
    expect(randomLook(() => 0)).toMatchObject({ shape: 'round', sculpt: { stone: stoneKinds[0] } });
    expect(randomLook(() => 0.999).sculpt?.stone).toBe(stoneKinds.at(-1));
  });
});
