import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { expect, it, vi } from 'vitest';
import { Automations } from './automations.component';
import { AutomationsFacade } from '../../application/facades/automations.facade';
import { BotsFacade } from '../../application/facades/bots.facade';
import { CompanionFacade } from '../../application/facades/companion.facade';
import { RegionShortcut } from '../../infrastructure/adapters/region-shortcut';

it('paints over the selection before attaching the flattened canvas on request', () => {
  const image = signal<ImageBitmap | null>(null);
  TestBed.configureTestingModule({
    providers: [
      { provide: BotsFacade, useValue: { selectedBotId: () => 'jeff' } },
      {
        provide: CompanionFacade,
        useValue: { id: () => 'jeff', server: () => 'local', face: () => ({ name: 'Jeff' }) },
      },
    ],
  }).overrideComponent(Automations, {
    set: {
      providers: [
        { provide: AutomationsFacade, useValue: { view: () => null } },
        { provide: RegionShortcut, useValue: { image, clear: () => image.set(null) } },
      ],
    },
  });
  const ctx = { drawImage: vi.fn(), fillRect: vi.fn(), fillStyle: '' };
  const spy = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  try {
    const fixture = TestBed.createComponent(Automations);
    const attach = vi.fn();
    fixture.componentInstance.region.subscribe(attach);
    fixture.detectChanges();
    image.set({ width: 200, height: 100 } as ImageBitmap);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const c = root.querySelector('canvas')!;
    c.getBoundingClientRect = () => new DOMRect(10, 10, 100, 50);
    c.setPointerCapture = vi.fn();
    c.toBlob = (fn) => fn(new Blob(['flattened']));
    c.dispatchEvent(new MouseEvent('pointerdown', { clientX: 20, clientY: 20 }));
    c.dispatchEvent(new MouseEvent('pointerup', { clientX: 60, clientY: 50 }));
    expect(ctx.fillRect).toHaveBeenCalledWith(20, 20, 80, 60);
    expect(ctx.fillStyle).toBe('#111');
    expect(attach).not.toHaveBeenCalled();
    Array.from(root.querySelectorAll('button'))
      .find((b) => b.textContent.includes('Attach to'))!
      .click();
    expect(attach).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'selection.png', size: 9 }),
    );
    expect(image()).toBeNull();
  } finally {
    spy.mockRestore();
  }
});
