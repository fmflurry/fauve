import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { CompanionDock } from '@/modules/bots/presentation/companion/companion-dock.component';

describe('CompanionDock', () => {
  it('names the golem and every place, marks the one that is open, and leads there', () => {
    const fixture = TestBed.createComponent(CompanionDock);
    fixture.componentRef.setInput('face', { id: 'moss', name: 'Moss', appearance: null });
    const chosen: unknown[] = [];
    fixture.componentInstance.chosen.subscribe((kind) => chosen.push(kind));
    fixture.detectChanges();
    const buttons = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
    ];
    expect(buttons[0]?.querySelector('fauve-companion-portrait')).not.toBeNull();
    const current = () =>
      buttons.filter((one) => one.getAttribute('aria-current') === 'page').map(text);
    const text = (button: HTMLElement) => button.textContent?.trim();
    expect(buttons.map(text)).toEqual([
      'Moss',
      'Threads',
      'Boards',
      'Channels',
      'Sketches',
      'Plugins',
    ]);
    expect(current()).toEqual(['Moss']);
    fixture.componentRef.setInput('open', 'channels');
    fixture.detectChanges();
    expect(current()).toEqual(['Channels']);
    buttons[1]?.click();
    buttons[5]?.click();
    buttons[0]?.click();
    expect(chosen).toEqual(['threads', 'plugins', null]);
  });
});
