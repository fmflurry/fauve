import { TestBed } from '@angular/core/testing';
import {
  glowColors,
  mascotColors,
  mascotShapes,
  mossColors,
  sproutKinds,
  type BotAppearance,
} from '@fauve/shared';
import { vi } from 'vitest';
import { Preferences } from '@/core/preferences';
import { StyleCreator } from './style-creator.component';

const id = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const stored: BotAppearance = {
  shape: 'round',
  color: '#b08a72',
  moss: '#6f9e3a',
  eyes: '#ff9a3c',
  sprout: 'leaf',
};

function render(appearance: BotAppearance | null = stored) {
  const fixture = TestBed.createComponent(StyleCreator);
  fixture.componentRef.setInput('botId', id);
  fixture.componentRef.setInput('appearance', appearance);
  const saved: (BotAppearance | null)[] = [];
  let closed = 0;
  fixture.componentInstance.save.subscribe((look) => saved.push(look));
  fixture.componentInstance.closed.subscribe(() => (closed += 1));
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (name: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  const preview = () => root.querySelector('.preview fauve-bot-avatar .body');
  return { fixture, root, saved, closed: () => closed, button, preview };
}

describe('StyleCreator', () => {
  it('keeps gaze local to the preview and resets it on cancel, discreet mode and teardown', () => {
    const { fixture, root, saved } = render();
    const stage = root.querySelector<HTMLElement>('.preview')!;
    const golem = stage.querySelector('fauve-bot-avatar') as HTMLElement;
    golem.getBoundingClientRect = () => new DOMRect(80, 20, 100, 100);
    const point = (type: string, pointerType = 'mouse') =>
      stage.dispatchEvent(
        new PointerEvent(type, { clientX: 250, clientY: 10, isPrimary: true, pointerType }),
      );
    const x = () => golem.style.getPropertyValue('--look-x');
    point('pointermove', 'touch');
    expect(x()).toBe('');
    point('pointerdown', 'touch');
    expect(x()).toBe('1');
    expect(golem.style.getPropertyValue('--look-y')).toBe('-1');
    expect(golem.classList.contains('wink')).toBe(true);
    point('pointercancel');
    expect(x()).toBe('');
    expect(golem.classList.contains('wink')).toBe(false);
    point('pointermove');
    expect(x()).toBe('1');
    const discreet = TestBed.inject(Preferences).discreetGolems;
    discreet.set(true);
    fixture.detectChanges();
    point('pointermove');
    expect(x()).toBe('');
    discreet.set(false);
    fixture.detectChanges();
    point('pointermove');
    expect(x()).toBe('1');
    fixture.destroy();
    point('pointermove');
    expect(x()).toBe('');
    expect(saved).toEqual([]);
  });

  it('keeps the latest mouse gaze after a wink but lets a tap return to rest', () => {
    const { root } = render();
    const stage = root.querySelector<HTMLElement>('.preview')!;
    const golem = stage.querySelector('fauve-bot-avatar') as HTMLElement;
    golem.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    const point = (type: string, pointerType: string, clientX: number) =>
      stage.dispatchEvent(new PointerEvent(type, { clientX, isPrimary: true, pointerType }));
    vi.useFakeTimers();
    try {
      point('pointerdown', 'mouse', 10);
      point('pointermove', 'mouse', 100);
      vi.advanceTimersByTime(1000);
      expect(golem.classList.contains('wink')).toBe(false);
      expect(golem.style.getPropertyValue('--look-x')).toBe('1');
      point('pointerdown', 'touch', 0);
      expect(golem.style.getPropertyValue('--look-x')).toBe('-1');
      vi.advanceTimersByTime(1000);
      expect(golem.style.getPropertyValue('--look-x')).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('updates the preview as a choice changes, and saves nothing on Cancel', () => {
    const { fixture, root, saved, closed, button, preview } = render();
    const tall = root.querySelector<HTMLInputElement>('input[name="shape"][value="tall"]');
    expect(tall).not.toBeNull();
    tall?.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.draft().shape).toBe('tall');
    expect(preview()?.getAttribute('points')).not.toBe(null);
    button('Cancel')?.click();
    expect(saved).toEqual([]);
    expect(closed()).toBe(1);
  });

  it('keeps the selected species when editing a saved style', () => {
    const { fixture, root, saved, button } = render({ ...stored, species: 'lynx' });
    expect(button('Lynx')?.getAttribute('aria-pressed')).toBe('true');
    button('Tiger')?.click();
    fixture.detectChanges();
    root.querySelector<HTMLInputElement>('input[value="wide"]')?.click();
    fixture.detectChanges();
    button('Save')?.click();
    expect(saved[0]).toMatchObject({ species: 'tigre', shape: 'wide' });
  });

  it('saves the draft once on Save', () => {
    const { fixture, root, saved, button } = render();
    root.querySelector<HTMLButtonElement>('[role="tab"]#style-tab-colors')?.click();
    fixture.detectChanges();
    root.querySelector<HTMLInputElement>(`input[name="eyes"][value="${glowColors[3]}"]`)?.click();
    fixture.detectChanges();
    button('Save')?.click();
    expect(saved).toEqual([{ ...stored, eyes: glowColors[3] }]);
  });

  it('keeps the stone, the mark, the eyes and the glow that only the companion has', () => {
    const sculpt = { stone: 'basalt', sigil: 'bolt', gaze: 'bright', aura: 'embers' } as const;
    const { fixture, root, saved, button } = render({ ...stored, sculpt });
    root.querySelector<HTMLInputElement>('input[name="shape"][value="tall"]')?.click();
    fixture.detectChanges();
    button('Save')?.click();
    expect(saved).toEqual([{ ...stored, shape: 'tall', sculpt }]);
  });

  it('Reset goes back to the generated look and saves null', () => {
    const { saved, button } = render();
    button('Reset')?.click();
    button('Save')?.click();
    expect(saved).toEqual([null]);
  });

  it('Randomize stays within the allowed values', () => {
    const { fixture, button } = render(null);
    for (let round = 0; round < 25; round += 1) {
      button('Randomize')?.click();
      const look = fixture.componentInstance.draft();
      expect(mascotShapes).toContain(look.shape);
      expect(sproutKinds).toContain(look.sprout);
      expect([...mascotColors, ...glowColors]).toContain(look.color);
      expect(mossColors).toContain(look.moss);
      expect(glowColors).toContain(look.eyes);
    }
  });

  it('keeps the draft when the bot list hands in an equal look again', () => {
    const { fixture, root } = render();
    root.querySelector<HTMLInputElement>('input[name="shape"][value="tall"]')?.click();
    fixture.componentRef.setInput('appearance', { ...stored });
    fixture.detectChanges();
    expect(fixture.componentInstance.draft().shape).toBe('tall');
  });

  it('saves null when an untouched generated look is saved', () => {
    const { saved, button } = render(null);
    button('Save')?.click();
    expect(saved).toEqual([null]);
  });

  it('resets the draft when a different stored look arrives mid-edit', () => {
    const { fixture, root } = render();
    root.querySelector<HTMLInputElement>('input[name="shape"][value="tall"]')?.click();
    fixture.componentRef.setInput('appearance', { ...stored, shape: 'pebble' });
    fixture.detectChanges();
    expect(fixture.componentInstance.draft().shape).toBe('pebble');
  });

  it('cancels on Escape', () => {
    const { root, saved, closed } = render();
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(saved).toEqual([]);
    expect(closed()).toBe(1);
  });

  it('moves between tabs with the arrow keys', () => {
    const { fixture, root } = render();
    const tabs = () => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    tabs()[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[1]);
    tabs()[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    tabs()[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs()[2]?.getAttribute('aria-controls')).toBe('style-panel-colors');
    expect(tabs()[0]?.getAttribute('aria-controls')).toBeNull();
    tabs()[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    fixture.detectChanges();
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');
    tabs()[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    fixture.detectChanges();
    expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
  });

  it('keeps a stored color that is not in a palette as a choice', () => {
    const { fixture, root } = render({ ...stored, color: '#123456' });
    root.querySelector<HTMLButtonElement>('[role="tab"]#style-tab-colors')?.click();
    fixture.detectChanges();
    const current = () =>
      root.querySelector<HTMLInputElement>('input[name="color"][value="#123456"]');
    expect(current()?.checked).toBe(true);
    root
      .querySelector<HTMLInputElement>(`input[name="color"][value="${mascotColors[0]}"]`)
      ?.click();
    fixture.detectChanges();
    expect(current()).not.toBeNull();
    expect(current()?.checked).toBe(false);
  });
});
