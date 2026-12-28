import { TestBed } from '@angular/core/testing';
import { BrowserFullscreenAdapter } from '@/modules/bots/infrastructure/adapters/fullscreen.adapter';

describe('BrowserFullscreenAdapter', () => {
  const original = {
    request: Object.getOwnPropertyDescriptor(document.documentElement, 'requestFullscreen'),
    exit: Object.getOwnPropertyDescriptor(document, 'exitFullscreen'),
    element: Object.getOwnPropertyDescriptor(document, 'fullscreenElement'),
  };
  let asked: number;
  let left: number;
  let isFullScreen: boolean;

  beforeEach(() => {
    asked = 0;
    left = 0;
    isFullScreen = false;
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: () => {
        asked += 1;
        isFullScreen = true;
        return Promise.resolve();
      },
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: () => {
        left += 1;
        isFullScreen = false;
        return Promise.resolve();
      },
    });
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => (isFullScreen ? document.documentElement : null),
    });
    TestBed.configureTestingModule({ providers: [BrowserFullscreenAdapter] });
  });

  afterEach(() => {
    restore('requestFullscreen', original.request, document.documentElement);
    restore('exitFullscreen', original.exit, document);
    restore('fullscreenElement', original.element, document);
  });

  it('asks the page for its full screen once, and leaves it once', () => {
    const screen = TestBed.inject(BrowserFullscreenAdapter);
    screen.enter();
    screen.enter();
    expect(asked).toBe(1);
    screen.exit();
    screen.exit();
    expect(left).toBe(1);
  });

  it('reports the page leaving full screen on its own, as Escape or F11 does', () => {
    const screen = TestBed.inject(BrowserFullscreenAdapter);
    const seen: boolean[] = [];
    screen.changes().subscribe((full) => seen.push(full));
    isFullScreen = true;
    document.dispatchEvent(new Event('fullscreenchange'));
    isFullScreen = false;
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(seen).toEqual([true, false]);
  });

  it('does nothing when the page has no full screen of its own, as on an iPhone', () => {
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
    const screen = TestBed.inject(BrowserFullscreenAdapter);
    expect(() => screen.enter()).not.toThrow();
    expect(asked).toBe(0);
  });
});

function restore(name: string, descriptor: PropertyDescriptor | undefined, target: object): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(target, name);
    return;
  }
  Object.defineProperty(target, name, descriptor);
}
