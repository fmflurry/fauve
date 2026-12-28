import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SidebarState,
  sidebarOpenKey,
  sidebarWidthDefault,
  sidebarWidthKey,
  sidebarWidthMax,
  sidebarWidthMin,
} from '@/modules/bots/core/rules/sidebar-state';
import {
  SidePanelGrid,
  SidePanelResize,
  SidePanelToggle,
} from '@/modules/bots/presentation/side-panel/side-panel';

@Component({
  imports: [SidePanelGrid, SidePanelResize, SidePanelToggle],
  template: `
    <div class="page" fauveSidePanelGrid>
      @if (sidebar.open()) {
        <nav id="panel"><a href="#" class="item">Item</a><fauve-side-panel-resize /></nav>
      }
      <fauve-side-panel-toggle controls="panel" />
      <main><input class="field" /></main>
    </div>
  `,
})
class View {
  constructor(readonly sidebar: SidebarState) {}
}

@Component({
  imports: [SidePanelGrid],
  template: `<div
    class="shell"
    fauveSidePanelGrid
    [sidePanelTrailing]="trailing()"
    [sidePanelOff]="off()"
  ></div>`,
})
class GolemsView {
  readonly trailing = signal(true);
  readonly off = signal(false);
}

function render(): { host: HTMLElement; detect: () => void } {
  TestBed.resetTestingModule();
  const fixture = TestBed.createComponent(View);
  fixture.detectChanges();
  return { host: fixture.nativeElement as HTMLElement, detect: () => fixture.detectChanges() };
}

function pointer(type: string, clientX: number): PointerEvent {
  return new MouseEvent(type, { clientX, button: 0, bubbles: true }) as PointerEvent;
}

function shortcut(target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'b',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe('the shared side panel', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('lays the panel out at the stored width', () => {
    localStorage.setItem(sidebarWidthKey, '340');
    const { host } = render();
    const page = host.querySelector<HTMLElement>('.page');
    expect(page?.style.gridTemplateColumns).toBe('340px minmax(0, 1fr)');
    expect(page?.style.paddingLeft).toBe('');
    const handle = host.querySelector('fauve-side-panel-resize');
    expect(handle?.getAttribute('role')).toBe('separator');
    expect(handle?.getAttribute('aria-valuenow')).toBe('340');
    expect(handle?.getAttribute('aria-valuemin')).toBe(String(sidebarWidthMin));
    expect(handle?.getAttribute('aria-valuemax')).toBe(String(sidebarWidthMax));
  });

  it('keeps the golem panel as a last column, and lays out nothing while turned off', () => {
    localStorage.setItem(sidebarWidthKey, '340');
    TestBed.resetTestingModule();
    const fixture = TestBed.createComponent(GolemsView);
    fixture.detectChanges();
    const shell = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.shell');
    expect(shell?.style.gridTemplateColumns).toBe('340px minmax(0, 1fr) 320px');

    TestBed.inject(SidebarState).setOpen(false);
    fixture.detectChanges();
    expect(shell?.style.gridTemplateColumns).toBe('minmax(0, 1fr) 320px');
    expect(shell?.style.paddingLeft).toBe('2.75rem');

    fixture.componentInstance.off.set(true);
    fixture.detectChanges();
    expect(shell?.style.gridTemplateColumns).toBe('');
    expect(shell?.style.paddingLeft).toBe('');
  });

  it('resizes by dragging the edge, within the limits, and remembers the width', () => {
    const { host, detect } = render();
    const handle = host.querySelector<HTMLElement>('fauve-side-panel-resize');
    if (handle === null) {
      throw new Error('no handle');
    }
    handle.dispatchEvent(pointer('pointerdown', 300));
    handle.dispatchEvent(pointer('pointermove', 360));
    detect();
    expect(TestBed.inject(SidebarState).width()).toBe(sidebarWidthDefault + 60);
    expect(host.querySelector<HTMLElement>('.page')?.style.gridTemplateColumns).toBe(
      `${sidebarWidthDefault + 60}px minmax(0, 1fr)`,
    );
    handle.dispatchEvent(pointer('pointermove', 2000));
    expect(localStorage.getItem(sidebarWidthKey)).toBe(String(sidebarWidthMax));
    handle.dispatchEvent(pointer('pointermove', -2000));
    expect(localStorage.getItem(sidebarWidthKey)).toBe(String(sidebarWidthMin));
    handle.dispatchEvent(pointer('pointerup', -2000));
    handle.dispatchEvent(pointer('pointermove', 400));
    expect(localStorage.getItem(sidebarWidthKey)).toBe(String(sidebarWidthMin));

    expect(render().host.querySelector<HTMLElement>('.page')?.style.gridTemplateColumns).toBe(
      `${sidebarWidthMin}px minmax(0, 1fr)`,
    );
  });

  it('brings back the first width on a double click, and moves with the arrow keys', () => {
    localStorage.setItem(sidebarWidthKey, '400');
    const { host } = render();
    const handle = host.querySelector<HTMLElement>('fauve-side-panel-resize');
    const state = TestBed.inject(SidebarState);
    handle?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(state.width()).toBe(sidebarWidthDefault);
    expect(localStorage.getItem(sidebarWidthKey)).toBeNull();

    handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(state.width()).toBe(sidebarWidthDefault + 16);
    handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(state.width()).toBe(sidebarWidthDefault - 16);
    handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(state.width()).toBe(sidebarWidthMax);
    handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(state.width()).toBe(sidebarWidthMin);
    handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(state.width()).toBe(sidebarWidthDefault);
  });

  it('hides and shows the panel from its toggle, keeping a strip for it, and remembers it', () => {
    localStorage.setItem(sidebarWidthKey, '320');
    const { host, detect } = render();
    const button = host.querySelector<HTMLButtonElement>('fauve-side-panel-toggle button');
    expect(button?.getAttribute('aria-label')).toBe('Hide side panel');
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(button?.getAttribute('aria-controls')).toBe('panel');

    button?.click();
    detect();
    expect(host.querySelector('#panel')).toBeNull();
    expect(button?.getAttribute('aria-label')).toBe('Show side panel');
    expect(button?.getAttribute('aria-controls')).toBeNull();
    expect(host.querySelector('fauve-side-panel-toggle')?.classList).toContain('railed');
    const page = host.querySelector<HTMLElement>('.page');
    expect(page?.style.gridTemplateColumns).toBe('minmax(0, 1fr)');
    expect(page?.style.paddingLeft).toBe('2.75rem');
    expect(localStorage.getItem(sidebarOpenKey)).toBe('closed');

    const again = render();
    expect(again.host.querySelector('#panel')).toBeNull();
    again.host.querySelector<HTMLButtonElement>('fauve-side-panel-toggle button')?.click();
    again.detect();
    expect(again.host.querySelector('#panel')).not.toBeNull();
    expect(again.host.querySelector<HTMLElement>('.page')?.style.gridTemplateColumns).toBe(
      '320px minmax(0, 1fr)',
    );
    expect(localStorage.getItem(sidebarOpenKey)).toBe('open');
  });

  it('toggles on Cmd/Ctrl+B, but not while typing in a field', () => {
    const { host, detect } = render();
    const state = TestBed.inject(SidebarState);
    const link = host.querySelector<HTMLAnchorElement>('#panel .item');
    link?.focus();

    const event = shortcut(link ?? document.body);
    detect();
    expect(event.defaultPrevented).toBe(true);
    expect(state.open()).toBe(false);
    expect(document.activeElement).toBe(
      host.querySelector('fauve-side-panel-toggle button') as Element,
    );

    const field = host.querySelector<HTMLInputElement>('.field');
    expect(shortcut(field ?? document.body).defaultPrevented).toBe(false);
    expect(state.open()).toBe(false);

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'b', metaKey: true, bubbles: true, cancelable: true }),
    );
    detect();
    expect(state.open()).toBe(true);
    expect(host.querySelector('#panel')).not.toBeNull();
  });
});
