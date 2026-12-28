import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ZoomableImage } from '@/modules/bots/presentation/attachment-viewer/zoomable-image.component';

@Component({
  imports: [ZoomableImage],
  template: `<fauve-zoomable-image src="data:image/png;base64,AA==" alt="Nod" />`,
})
class Host {}

let resized: (() => void)[] = [];
class FakeResizeObserver {
  constructor(private readonly callback: () => void) {}
  observe(): void {
    resized.push(this.callback);
  }
  disconnect(): void {
    resized = resized.filter((each) => each !== this.callback);
  }
}

function show(natural = { width: 1000, height: 3000 }, initial = { width: 800, height: 600 }) {
  const fixture = TestBed.createComponent(Host);
  document.body.append(fixture.nativeElement as HTMLElement);
  fixture.detectChanges();
  TestBed.tick();
  const root = fixture.nativeElement as HTMLElement;
  const stage = root.querySelector<HTMLElement>('.stage') as HTMLElement;
  const image = root.querySelector<HTMLImageElement>('img') as HTMLImageElement;
  const size = { ...initial };
  Object.defineProperties(stage, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  });
  stage.getBoundingClientRect = () => new DOMRect(0, 0, size.width, size.height);
  const resize = (width: number, height: number): void => {
    size.width = width;
    size.height = height;
    resized.forEach((callback) => callback());
    fixture.detectChanges();
  };
  Object.defineProperties(image, {
    naturalWidth: { value: natural.width },
    naturalHeight: { value: natural.height },
  });
  let dismissed = 0;
  (
    fixture.debugElement.query(By.directive(ZoomableImage)).componentInstance as ZoomableImage
  ).dismissed.subscribe(() => (dismissed += 1));
  image.dispatchEvent(new Event('load'));
  fixture.detectChanges();
  const level = (): string | undefined => root.querySelector('.zoom-level')?.textContent?.trim();
  const click = (name: string): void => {
    [...root.querySelectorAll<HTMLButtonElement>('.zoom-bar button')]
      .find((each) => (each.getAttribute('aria-label') ?? each.textContent?.trim()) === name)
      ?.click();
    fixture.detectChanges();
  };
  const press = (key: string, target: EventTarget = document.body): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  };
  const pointer = (type: string, x: number, y: number, pointerId = 1): void => {
    stage.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId,
        pointerType: 'mouse',
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: x,
        clientY: y,
      }),
    );
    fixture.detectChanges();
  };
  const finger = (type: string, x: number, y: number, pointerId = 1, timeStamp?: number): void => {
    const event = new PointerEvent(type, {
      bubbles: true,
      pointerId,
      pointerType: 'touch',
      clientX: x,
      clientY: y,
    });
    if (timeStamp !== undefined) {
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    }
    stage.dispatchEvent(event);
    fixture.detectChanges();
  };
  const tap = (x: number, y: number, timeStamp: number): void => {
    finger('pointerdown', x, y, 1, timeStamp);
    finger('pointerup', x, y, 1, timeStamp + 60);
  };
  return {
    fixture,
    root,
    stage,
    image,
    level,
    click,
    press,
    pointer,
    finger,
    tap,
    resize,
    dismissals: () => dismissed,
  };
}

describe('ZoomableImage', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', FakeResizeObserver));
  afterEach(() => {
    vi.unstubAllGlobals();
    resized = [];
  });

  it('says so when the bytes are not an image, with no zoom to offer', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector('img')?.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(root.querySelector('.failed')?.textContent?.trim()).toBe(
      'This image cannot be shown. Download it to open it on this device.',
    );
    expect(root.querySelector('.stage')).toBeNull();
    expect(root.querySelector('[role="group"]')).toBeNull();
  });

  it('follows the window while fitted, and keeps a chosen zoom in view when it shrinks', () => {
    const { image, level, click, pointer, resize } = show();
    resize(400, 300);
    expect(level()).toBe('10%');
    expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 0px))');
    resize(800, 600);
    click('Actual size');
    pointer('pointerdown', 400, 300);
    pointer('pointermove', 400, -9000);
    pointer('pointerup', 400, -9000);
    expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + -1200px))');
    resize(800, 1000);
    expect(level()).toBe('100%');
    expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + -1000px))');
  });

  it('closes on a click around the image, never on the image or at the end of a drag', () => {
    const { pointer, click, dismissals } = show();
    pointer('pointerdown', 400, 300);
    pointer('pointerup', 400, 300);
    expect(dismissals()).toBe(0);

    click('Actual size');
    pointer('pointerdown', 400, 300);
    pointer('pointermove', 700, 300);
    pointer('pointerup', 700, 300);
    expect(dismissals()).toBe(0);

    click('Fit');
    pointer('pointerdown', 700, 300);
    pointer('pointerup', 703, 302);
    expect(dismissals()).toBe(1);
  });

  it('leaves a click around the image to the toolbar buttons and other mouse buttons', () => {
    const { stage, fixture, dismissals } = show();
    for (const button of [1, 2]) {
      stage.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'mouse',
          button,
          clientX: 700,
          clientY: 300,
        }),
      );
      stage.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'mouse',
          button,
          clientX: 700,
          clientY: 300,
        }),
      );
      fixture.detectChanges();
    }
    expect(dismissals()).toBe(0);
  });

  it('turns a wheel in lines or pages into pixels', () => {
    const { stage, level, fixture, click } = show();
    const wheel = (deltaY: number, deltaMode: number): void => {
      stage.dispatchEvent(
        new WheelEvent('wheel', { deltaY, deltaMode, bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
    };
    wheel(-3, WheelEvent.DOM_DELTA_LINE);
    expect(level()).toBe('22%');
    click('Fit');
    wheel(-1, WheelEvent.DOM_DELTA_PAGE);
    expect(level()).toBe('66%');
  });

  it('ends a drag whose release it missed', () => {
    const { image, click, pointer, stage, fixture } = show();
    click('Actual size');
    pointer('pointerdown', 400, 300);
    stage.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'mouse',
        buttons: 0,
        clientX: 400,
        clientY: 100,
        bubbles: true,
      }),
    );
    fixture.detectChanges();
    expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 0px))');
    expect(stage.classList).not.toContain('dragging');
  });
  it('opens fitted to the stage, centred', () => {
    const { image, level } = show();
    expect(level()).toBe('20%');
    expect(image.style.width).toBe('200px');
    expect(image.style.height).toBe('600px');
    expect(image.classList).toContain('ready');
    expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 0px))');
  });

  it('zooms with the toolbar, and goes back to fit or actual size', () => {
    const { level, click } = show();
    click('Zoom in');
    expect(level()).toBe('25%');
    click('Zoom out');
    click('Zoom out');
    expect(level()).toBe('16%');
    click('Actual size');
    expect(level()).toBe('100%');
    click('Fit');
    expect(level()).toBe('20%');
  });

  it('zooms with the mouse wheel and never scrolls the page under it', () => {
    const { stage, level, fixture } = show();
    const wheel = new WheelEvent('wheel', {
      deltaY: -100,
      clientX: 400,
      clientY: 300,
      bubbles: true,
      cancelable: true,
    });
    stage.dispatchEvent(wheel);
    fixture.detectChanges();
    expect(wheel.defaultPrevented).toBe(true);
    expect(level()).toBe('24%');
  });

  it('drags the zoomed image with the left button, within its edges', () => {
    const { image, click, pointer } = show();
    click('Actual size');
    pointer('pointerdown', 400, 300);
    pointer('pointermove', 450, 100);
    pointer('pointerup', 450, 100);
    expect(image.style.transform).toBe('translate(calc(-50% + 50px), calc(-50% + -200px))');
    pointer('pointerdown', 400, 300);
    pointer('pointermove', 9000, 9000);
    pointer('pointerup', 9000, 9000);
    expect(image.style.transform).toBe('translate(calc(-50% + 100px), calc(-50% + 1200px))');
    pointer('pointermove', 0, 0);
    expect(image.style.transform).toBe('translate(calc(-50% + 100px), calc(-50% + 1200px))');
  });

  it('pinches with two fingers', () => {
    const { level, pointer } = show();
    pointer('pointerdown', 300, 300, 1);
    pointer('pointerdown', 500, 300, 2);
    pointer('pointermove', 700, 300, 2);
    expect(level()).toBe('40%');
  });

  it('zooms with a WebKit trackpad pinch, and leaves a touch pinch to the pointers', () => {
    const { stage, level, fixture, pointer } = show();
    const gesture = (type: string, scale: number): Event => {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        scale,
        clientX: 400,
        clientY: 300,
      });
      stage.dispatchEvent(event);
      fixture.detectChanges();
      return event;
    };
    expect(gesture('gesturestart', 1).defaultPrevented).toBe(true);
    expect(gesture('gesturechange', 1.5).defaultPrevented).toBe(true);
    expect(level()).toBe('30%');
    gesture('gesturechange', 3);
    expect(level()).toBe('60%');
    pointer('pointerdown', 300, 300, 1);
    pointer('pointerdown', 500, 300, 2);
    gesture('gesturestart', 1);
    gesture('gesturechange', 2);
    expect(level()).toBe('60%');
  });

  it('shows the grabbing hand only while the image can move', () => {
    const { stage, click, pointer } = show();
    pointer('pointerdown', 400, 300);
    expect(stage.classList).not.toContain('dragging');
    pointer('pointermove', 401, 300);
    pointer('pointerup', 401, 300);
    stage.dispatchEvent(new MouseEvent('dblclick', { clientX: 400, clientY: 300, bubbles: true }));
    click('Fit');
    click('Actual size');
    pointer('pointerdown', 400, 300);
    expect(stage.classList).toContain('dragging');
    pointer('pointerup', 400, 300);
    expect(stage.classList).not.toContain('dragging');
  });

  it('answers + - 0 1 anywhere, and the arrows only on the focused image', () => {
    const { stage, image, level, press } = show();
    expect(press('+').defaultPrevented).toBe(true);
    expect(level()).toBe('25%');
    press('-');
    expect(level()).toBe('20%');
    press('1');
    expect(level()).toBe('100%');
    expect(press('ArrowDown').defaultPrevented).toBe(false);
    expect(press('ArrowDown', stage).defaultPrevented).toBe(true);
    expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + -60px))');
    press('0');
    expect(level()).toBe('20%');
    const browserZoom = new KeyboardEvent('keydown', { key: '+', metaKey: true, bubbles: true });
    document.body.dispatchEvent(browserZoom);
    expect(level()).toBe('20%');
  });

  it('toggles fit and actual size on a double click', () => {
    const { stage, level, fixture } = show();
    stage.dispatchEvent(new MouseEvent('dblclick', { clientX: 400, clientY: 300, bubbles: true }));
    fixture.detectChanges();
    expect(level()).toBe('100%');
    stage.dispatchEvent(new MouseEvent('dblclick', { clientX: 400, clientY: 300, bubbles: true }));
    fixture.detectChanges();
    expect(level()).toBe('20%');
  });

  describe('on a touch screen', () => {
    let frames: FrameRequestCallback[] = [];
    beforeEach(() => {
      frames = [];
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      });
      vi.stubGlobal('cancelAnimationFrame', () => undefined);
    });

    it('zooms twice as large on a double tap, around the tap, and back to fit on the next', () => {
      const { stage, image, level, tap, fixture } = show();
      tap(400, 100, 1000);
      expect(level()).toBe('20%');
      tap(402, 102, 1200);
      expect(level()).toBe('40%');
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 198px))');
      const late = new MouseEvent('dblclick', { clientX: 400, clientY: 100, bubbles: true });
      Object.defineProperty(late, 'timeStamp', { value: 1300 });
      stage.dispatchEvent(late);
      fixture.detectChanges();
      expect(level()).toBe('40%');
      tap(400, 100, 3000);
      tap(400, 100, 3200);
      expect(level()).toBe('20%');
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 0px))');
    });

    it('takes two taps far apart in time or place as two single taps', () => {
      const { level, tap } = show();
      tap(400, 300, 1000);
      tap(400, 300, 1600);
      expect(level()).toBe('20%');
      tap(100, 300, 1700);
      expect(level()).toBe('20%');
    });

    it('moves a zoomed image with one finger, and glides on after a flick', () => {
      const { image, click, finger, fixture } = show();
      click('Actual size');
      finger('pointerdown', 400, 500, 1, 1000);
      finger('pointermove', 400, 450, 1, 1016);
      finger('pointermove', 400, 300, 1, 1032);
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + -200px))');
      finger('pointerup', 400, 300, 1, 1040);
      const glide = (): string => {
        frames.splice(0).forEach((frame) => frame(2000));
        fixture.detectChanges();
        return image.style.transform;
      };
      expect(glide()).not.toBe('translate(calc(-50% + 0px), calc(-50% + -200px))');
      finger('pointerdown', 400, 300, 1, 3000);
      finger('pointermove', 400, 200, 1, 3016);
      const rested = image.style.transform;
      finger('pointerup', 400, 200, 1, 3400);
      expect(glide()).toBe(rested);
    });

    it('closes on a pull down from the fitted image, and springs back from a short one', () => {
      const { image, finger, dismissals } = show();
      finger('pointerdown', 400, 200, 1, 1000);
      finger('pointermove', 400, 260, 1, 1100);
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 60px))');
      expect(image.style.opacity).not.toBe('');
      finger('pointerup', 400, 260, 1, 1400);
      expect(dismissals()).toBe(0);
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 0px))');
      finger('pointerdown', 400, 200, 1, 2000);
      finger('pointermove', 400, 300, 1, 2100);
      finger('pointermove', 400, 400, 1, 2200);
      finger('pointerup', 400, 400, 1, 2210);
      expect(dismissals()).toBe(1);
    });

    it('pans a zoomed image down instead of closing, and a second finger pinches', () => {
      const { image, level, click, finger, dismissals } = show();
      click('Actual size');
      finger('pointerdown', 400, 200, 1, 1000);
      finger('pointermove', 400, 400, 1, 1100);
      finger('pointerup', 400, 400, 1, 1500);
      expect(dismissals()).toBe(0);
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 200px))');
      click('Fit');
      finger('pointerdown', 300, 300, 1, 2000);
      finger('pointerdown', 500, 300, 2, 2010);
      finger('pointermove', 600, 300, 2, 2050);
      finger('pointerup', 600, 300, 2, 2060);
      finger('pointerup', 300, 300, 1, 2070);
      expect(level()).toBe('30%');
      expect(dismissals()).toBe(0);
    });

    it('opens a long image on a phone as wide as the screen, top first', () => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
      const { image, level, finger, click, tap } = show(
        { width: 390, height: 4998 },
        { width: 390, height: 780 },
      );
      expect(level()).toBe('100%');
      expect(image.style.width).toBe('390px');
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 2109px))');
      finger('pointerdown', 200, 600, 1, 1000);
      finger('pointermove', 200, 300, 1, 1100);
      finger('pointerup', 200, 300, 1, 1500);
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 1809px))');
      tap(195, 390, 2000);
      tap(195, 390, 2200);
      expect(level()).toBe('200%');
      tap(195, 390, 3000);
      tap(195, 390, 3200);
      expect(level()).toBe('100%');
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 1809px))');
      click('Fit');
      expect(image.style.transform).toBe('translate(calc(-50% + 0px), calc(-50% + 2109px))');
    });
  });
});
