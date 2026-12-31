import { TestBed } from '@angular/core/testing';
import { mascotAppearance } from '@fauve/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GolemStage } from '@/modules/bots/presentation/golem-stage/golem-stage.component';

// The test browser has no WebGL, which is the case this covers.
describe('GolemStage without a graphics card', () => {
  beforeAll(async () => {
    // Keep the first compilation of the lazy 3D engine out of the fallback render check.
    await import('./engine/golem-scene');
  });

  async function raise(rubble: boolean) {
    const fixture = TestBed.createComponent(GolemStage);
    let woke = 0;
    fixture.componentInstance.woke.subscribe(() => (woke += 1));
    fixture.componentRef.setInput('look', mascotAppearance('moss', null));
    fixture.componentRef.setInput('spot', { x: 0.25, y: 0.5, tall: 0.6, wide: 0.4 });
    fixture.componentRef.setInput('rubble', rubble);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    await expect.poll(() => (fixture.detectChanges(), host.querySelector('.flat'))).not.toBeNull();
    return { fixture, host, woke: () => woke };
  }

  it('stands the flat golem where the page wants it', async () => {
    const { host, woke } = await raise(false);
    const flat = host.querySelector<HTMLElement>('.flat');
    expect(flat?.style.left).toBe('25%');
    expect(flat?.style.top).toBe('50%');
    expect(host.querySelector('canvas.lit')).toBeNull();
    expect(woke()).toBe(0);
  });

  it('still says when it wakes, so that nobody waits for stones that never move', async () => {
    const { fixture, host, woke } = await raise(true);
    expect(host.querySelector('.flat.rubble')).not.toBeNull();
    expect(woke()).toBe(0);
    fixture.componentRef.setInput('rubble', false);
    fixture.detectChanges();
    expect(host.querySelector('.flat.rubble')).toBeNull();
    expect(woke()).toBe(1);
  });

  it('says it too when the owner wakes it before the engine has arrived', async () => {
    const fixture = TestBed.createComponent(GolemStage);
    let woke = 0;
    fixture.componentInstance.woke.subscribe(() => (woke += 1));
    fixture.componentRef.setInput('look', mascotAppearance('moss', null));
    fixture.componentRef.setInput('rubble', true);
    fixture.detectChanges();
    fixture.componentRef.setInput('rubble', false);
    fixture.detectChanges();
    await expect.poll(() => (fixture.detectChanges(), woke)).toBe(1);
  });

  it('says that it cannot draw another golem, so that nobody waits for its picture', async () => {
    const { fixture } = await raise(false);
    const drawn: unknown[] = [];
    fixture.componentInstance.sketched.subscribe((sketch) => drawn.push(sketch));
    const look = mascotAppearance('coder', null);
    fixture.componentRef.setInput('sitter', look);
    fixture.detectChanges();
    expect(drawn).toEqual([{ look, picture: null }]);
  });
});

/** The scene as the hand meets it: a golem in the middle of the canvas, a job at its top left. */
class HandledScene {
  readonly log: string[] = [];
  readonly partAt = (x: number, y: number) =>
    Math.hypot(x - 0.5, y - 0.5) < 0.2 ? ('belly' as const) : null;
  readonly jobAnchors = () => [
    { id: 'near', x: 0.1, y: 0.1, behind: false },
    { id: 'hidden', x: 0.5, y: 0.5, behind: true },
  ];
  readonly notice = (near: boolean) => void this.log.push(`notice ${near}`);
  readonly grab = () => void this.log.push('grab');
  readonly drag = (x: number, y: number) =>
    void this.log.push(`drag ${x.toFixed(2)} ${y.toFixed(2)}`);
  readonly release = () => void this.log.push('release');
  readonly touch = (part: string) => void this.log.push(`touch ${part}`);
  readonly setLook = () => undefined;
  readonly setPhone = () => undefined;
  readonly setMood = () => undefined;
  readonly setSparks = () => undefined;
  readonly dispose = () => undefined;
}

describe('GolemStage in the hands of the owner', () => {
  it('paints feedback before building only the latest look and keeps it until the first frame', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const fixture = TestBed.createComponent(GolemStage);
    const stage = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;
    const first = mascotAppearance('moss', null);
    const next = mascotAppearance('storm', null);
    let resolve!: () => void;
    const ready = new Promise<void>((done) => (resolve = done));
    const scene = Object.assign(new HandledScene(), {
      awake: true,
      setLook: vi.fn(() => ready),
      setFrame: vi.fn(),
      setVoice: vi.fn(),
      render: vi.fn(),
      resize: vi.fn(),
    });
    stage['raise'] = async () => {
      stage['scene'].set(scene as never);
      stage['watch'](scene as never);
    };
    try {
      fixture.componentRef.setInput('look', first);
      fixture.detectChanges();
      fixture.detectChanges();
      expect(host.querySelector('.skeleton [role=status]')).not.toBeNull();
      vi.advanceTimersToNextFrame();
      expect(scene.setLook).not.toHaveBeenCalled();
      fixture.componentRef.setInput('look', next);
      fixture.detectChanges();
      vi.advanceTimersToNextFrame();
      vi.advanceTimersToNextFrame();
      expect(scene.setLook).toHaveBeenCalledExactlyOnceWith(next);
      expect(scene.render).not.toHaveBeenCalled();
      expect(host.getAttribute('aria-busy')).toBe('true');
      resolve();
      await ready;
      expect(host.querySelector('.skeleton')).not.toBeNull();
      vi.advanceTimersToNextFrame();
      fixture.detectChanges();
      expect(scene.render).toHaveBeenCalled();
      expect(host.querySelector('.skeleton')).toBeNull();
      expect(host.getAttribute('aria-busy')).toBe('false');
      fixture.componentRef.setInput('look', { ...next });
      fixture.detectChanges();
      vi.advanceTimersByTime(60);
      expect(scene.setLook).toHaveBeenCalledTimes(1);
      expect(host.querySelector('.skeleton')).toBeNull();
      // A look changed behind a full conversation is only drawn once the stage is back.
      scene.render.mockClear();
      fixture.componentRef.setInput('resting', true);
      fixture.componentRef.setInput('look', first);
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(500);
      expect(scene.setLook).toHaveBeenCalledTimes(2);
      expect(scene.render).not.toHaveBeenCalled();
      fixture.componentRef.setInput('resting', false);
      fixture.detectChanges();
      vi.advanceTimersToNextFrame();
      fixture.detectChanges();
      expect(scene.render).toHaveBeenCalledExactlyOnceWith(0.016, false);
      expect(host.querySelector('.skeleton')).toBeNull();
      fixture.componentRef.setInput('look', next);
      fixture.detectChanges();
      fixture.destroy();
      vi.advanceTimersByTime(60);
      expect(scene.setLook).toHaveBeenCalledTimes(2);
    } finally {
      if (!fixture.componentRef.hostView.destroyed) fixture.destroy();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('samples the latest pointer once per frame and leaves the scene resting over menus', () => {
    const fixture = TestBed.createComponent(GolemStage);
    fixture.componentRef.setInput('look', mascotAppearance('moss', null));
    fixture.detectChanges();
    const scene = {
      awake: true,
      setFrame: vi.fn(),
      setVoice: vi.fn(),
      setPointer: vi.fn(),
      render: vi.fn(),
      resize: vi.fn(),
    };
    let draw: FrameRequestCallback;
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
      // The first draw also schedules Angular's own update for the lit canvas.
      draw ??= frame;
      return 1;
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const start = performance.now();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(start);
    try {
      fixture.componentInstance['watch'](scene as never);
      clock.mockReturnValue(start + 5000);
      for (const x of [10, 20, 30]) {
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: x }));
      }
      expect(scene.setPointer).not.toHaveBeenCalled();
      draw!(start + 5000);
      expect(scene.setPointer).toHaveBeenCalledTimes(1);
      expect(scene.setPointer.mock.calls[0][0]).toBeCloseTo(Math.tanh(30 / 260));
      expect(scene.render).toHaveBeenLastCalledWith(expect.any(Number), true);

      fixture.nativeElement
        .querySelector('canvas')
        .dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
      draw!(start + 5016);
      expect(scene.setPointer).toHaveBeenCalledTimes(2);
      expect(scene.render).toHaveBeenLastCalledWith(expect.any(Number), false);
    } finally {
      fixture.destroy();
      clock.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  function hold(type = 'mouse') {
    const fixture = TestBed.createComponent(GolemStage);
    const scene = new HandledScene();
    const chosen: string[] = [];
    fixture.componentInstance.chosen.subscribe((id) => chosen.push(id));
    fixture.componentRef.setInput('look', mascotAppearance('moss', null));
    fixture.componentInstance['size'] = { width: 400, height: 200 };
    fixture.componentInstance['scene'].set(scene as never);
    fixture.detectChanges();
    const canvas = (fixture.nativeElement as HTMLElement).querySelector('canvas');
    if (canvas === null) throw new Error('no canvas');
    let captured = false;
    canvas.setPointerCapture = () => void (captured = true);
    canvas.hasPointerCapture = () => captured;
    canvas.releasePointerCapture = () => void (captured = false);
    let held = false;
    const send = (name: string, x: number, y: number, over: PointerEventInit = {}): void => {
      if (name === 'pointerdown') held = true;
      canvas.dispatchEvent(
        new PointerEvent(name, {
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: type,
          isPrimary: true,
          button: 0,
          buttons: name === 'pointermove' && !held ? 0 : 1,
          ...over,
        }),
      );
      if (name === 'pointerup' || name === 'pointercancel') held = false;
      fixture.detectChanges();
    };
    /** Whether the page may still scroll under these fingers. */
    const scrolls = (...fingers: readonly (readonly [number, number])[]): boolean => {
      const event = new Event('touchstart', { cancelable: true });
      const touches = fingers.map(([clientX, clientY]) => ({ clientX, clientY }));
      return canvas.dispatchEvent(Object.assign(event, { touches }));
    };
    return {
      scene,
      chosen,
      send,
      scrolls,
      /** The keyboard of a phone closes, and the page gets its place back. */
      grow: (width: number, height: number) => {
        fixture.componentInstance['size'] = { width, height };
      },
      captured: () => captured,
      cursor: () => canvas.style.cursor,
    };
  }

  it('shows an open hand over the golem, a closed one while it holds it', () => {
    const { send, cursor } = hold();
    send('pointermove', 380, 190);
    expect(cursor()).toBe('');
    send('pointermove', 200, 100);
    expect(cursor()).toBe('grab');
    send('pointerdown', 200, 100);
    expect(cursor()).toBe('grabbing');
    send('pointerup', 200, 100);
    expect(cursor()).toBe('grab');
    send('pointerleave', 500, 100);
    expect(cursor()).toBe('');
  });

  it('tells a tap from a pull', () => {
    const { scene, send } = hold();
    send('pointerdown', 200, 100);
    send('pointermove', 203, 101);
    send('pointerup', 203, 101);
    expect(scene.log).toContain('touch belly');
    expect(scene.log).not.toContain('grab');
    scene.log.length = 0;
    send('pointerdown', 200, 100);
    send('pointermove', 260, 80);
    send('pointerup', 260, 80);
    expect(scene.log.slice(0, 3)).toEqual(['grab', 'drag 0.30 -0.10', 'release']);
    expect(scene.log).not.toContain('touch belly');
  });

  it('does not take a stage that grows under a still finger for a pull', () => {
    const { scene, send, grow } = hold('touch');
    send('pointerdown', 200, 100);
    grow(400, 300);
    send('pointermove', 200, 100);
    send('pointerup', 200, 100);
    expect(scene.log).toContain('touch belly');
    expect(scene.log).not.toContain('grab');
  });

  it('lets go without a tap when the system takes the finger away', () => {
    const { scene, send, cursor } = hold('touch');
    send('pointerdown', 200, 100);
    send('pointercancel', 200, 100);
    expect(scene.log).not.toContain('touch belly');
    send('pointerdown', 200, 100);
    send('pointermove', 260, 100);
    send('pointercancel', 260, 100);
    expect(scene.log).toContain('release');
    expect(cursor()).toBe('');
  });

  it('follows one finger only, and leaves the empty stage alone', () => {
    const { scene, send } = hold('touch');
    send('pointerdown', 380, 190);
    send('pointermove', 200, 100);
    send('pointerdown', 200, 100);
    send('pointerdown', 210, 100, { pointerId: 2, isPrimary: false });
    send('pointermove', 300, 100, { pointerId: 2, isPrimary: false });
    send('pointerup', 300, 100, { pointerId: 2, isPrimary: false });
    expect(scene.log.filter((entry) => !entry.startsWith('notice'))).toEqual([]);
    send('pointermove', 240, 100);
    expect(scene.log).toContain('drag 0.20 0.00');
  });

  it('opens the job whose light is pointed at, unless the golem hides it', () => {
    const { chosen, scene, send, cursor } = hold();
    send('pointermove', 42, 22);
    expect(cursor()).toBe('pointer');
    send('pointerdown', 42, 22);
    send('pointerup', 42, 22);
    expect(chosen).toEqual(['near']);
    send('pointerdown', 200, 100);
    send('pointerup', 200, 100);
    expect(chosen).toEqual(['near']);
    expect(scene.log).toContain('touch belly');
  });

  it('opens no job when the hand slides away from its light', () => {
    const { chosen, scene, send } = hold();
    send('pointerdown', 42, 22);
    send('pointermove', 142, 22);
    send('pointerup', 142, 22);
    expect(chosen).toEqual([]);
    expect(scene.log).not.toContain('grab');
    expect(scene.log).not.toContain('release');
  });

  it('keeps the page still under a finger on the golem or on a light, and there only', () => {
    const { scrolls } = hold('touch');
    expect(scrolls([200, 100])).toBe(false);
    expect(scrolls([42, 22])).toBe(false);
    expect(scrolls([380, 190])).toBe(true);
    expect(scrolls([200, 100], [380, 190])).toBe(true);
  });

  it('lets go when the release was lost', () => {
    const { scene, send, captured } = hold();
    send('pointerdown', 200, 100);
    send('pointermove', 260, 100);
    expect(captured()).toBe(true);
    send('pointermove', 280, 100, { buttons: 0 });
    expect(captured()).toBe(false);
    expect(scene.log).toContain('release');
    scene.log.length = 0;
    send('pointerdown', 200, 100);
    send('pointermove', 260, 100);
    send('lostpointercapture', 260, 100);
    expect(scene.log).toContain('release');
    expect(scene.log).not.toContain('touch belly');
  });

  it('leaves the click that opens a menu alone', () => {
    const { scene, send, captured, cursor } = hold();
    send('pointerdown', 200, 100, { ctrlKey: true });
    expect(captured()).toBe(false);
    expect(cursor()).not.toBe('grabbing');
    send('pointermove', 260, 100, { buttons: 0 });
    expect(scene.log).not.toContain('grab');
  });

  it('pauses rendering while the page is hidden and resumes when visible again', async () => {
    vi.useFakeTimers();
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 0;
    const cancel = vi.fn((id: number) => {
      frames.delete(id);
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = ++nextId;
      frames.set(id, cb);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', cancel);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const fixture = TestBed.createComponent(GolemStage);
    const stage = fixture.componentInstance;
    const scene = Object.assign(new HandledScene(), {
      awake: true,
      setLook: vi.fn(() => Promise.resolve()),
      setFrame: vi.fn(),
      setVoice: vi.fn(),
      render: vi.fn(),
      resize: vi.fn(),
    });
    stage['raise'] = async () => {
      stage['scene'].set(scene as never);
      stage['watch'](scene as never);
    };
    const flushFrames = async (time: number) => {
      const pending = [...frames.entries()];
      frames.clear();
      for (const [, cb] of pending) cb(time);
      await Promise.resolve();
    };
    try {
      fixture.componentRef.setInput('look', mascotAppearance('moss', null));
      fixture.detectChanges();
      await Promise.resolve();
      // Finish the two-frame setLook handoff so only the render loop remains active.
      await flushFrames(16);
      await flushFrames(32);
      await flushFrames(64);
      expect(scene.render).toHaveBeenCalled();

      scene.render.mockClear();
      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(cancel).toHaveBeenCalled();
      await flushFrames(96);
      expect(scene.render).not.toHaveBeenCalled();

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await flushFrames(128);
      expect(scene.render).toHaveBeenCalledOnce();
    } finally {
      fixture.destroy();
      visibility.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
