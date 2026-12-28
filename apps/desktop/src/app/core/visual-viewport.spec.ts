import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VisualFrameWatch } from '@/core/visual-viewport';

describe('VisualFrameWatch', () => {
  const root = document.documentElement;
  const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 844, scale: 1 });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    root.style.removeProperty('--visual-top');
    root.style.removeProperty('--visual-height');
    root.style.removeProperty('--keyboard-inset');
    Object.assign(viewport, { offsetTop: 0, height: 844, scale: 1 });
  });

  const start = (coarse: boolean): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)' && coarse,
    }));
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
      run();
      return 1;
    });
    vi.spyOn(root, 'clientHeight', 'get').mockReturnValue(844);
    TestBed.inject(VisualFrameWatch);
  };

  it('publishes the part of the page a touch screen shows above its keyboard', () => {
    start(true);
    expect(root.style.getPropertyValue('--visual-height')).toBe('844px');
    expect(root.style.getPropertyValue('--keyboard-inset')).toBe('0px');
    Object.assign(viewport, { height: 508, offsetTop: 40 });
    viewport.dispatchEvent(new Event('resize'));
    expect(root.style.getPropertyValue('--visual-top')).toBe('40px');
    expect(root.style.getPropertyValue('--visual-height')).toBe('508px');
    expect(root.style.getPropertyValue('--keyboard-inset')).toBe('296px');
    Object.assign(viewport, { scale: 2 });
    viewport.dispatchEvent(new Event('scroll'));
    expect(root.style.getPropertyValue('--visual-height')).toBe('');
  });

  it('sets nothing on a computer, so its layout stays as it was', () => {
    start(false);
    expect(root.style.getPropertyValue('--visual-height')).toBe('');
  });
});
