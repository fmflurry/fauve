import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RestartAura, auraMs, auraRadius, auraReach, dimMs } from './restart-aura';

describe('RestartAura', () => {
  let aura: RestartAura;
  const layers = () => document.querySelectorAll<HTMLCanvasElement>('.restart-aura');

  beforeEach(() => {
    vi.useFakeTimers();
    // jsdom has no WebGL. This is also what a web view without it answers.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    aura = TestBed.inject(RestartAura);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('dims the app where the light cannot be drawn, and still arrives', async () => {
    const arrived = vi.fn();
    void aura.rise().then(arrived);
    expect(layers()).toHaveLength(1);
    expect(layers()[0]!.style.background).toBe('var(--bg)');
    await vi.advanceTimersByTimeAsync(dimMs - 1);
    expect(arrived).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(arrived).toHaveBeenCalledOnce();
    // The app stays covered until its window closes.
    expect(layers()).toHaveLength(1);
  });

  it('reveals the app quietly and leaves it interactive without WebGL', async () => {
    const done = aura.reveal();
    expect(layers()[0]!.style.pointerEvents).toBe('none');
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    await vi.advanceTimersByTimeAsync(dimMs);
    await done;
    expect(layers()).toHaveLength(0);
  });

  it('never clears a new restart when a reveal finishes', async () => {
    void aura.reveal();
    void aura.rise();
    await vi.advanceTimersByTimeAsync(dimMs);
    expect(layers()).toHaveLength(1);
    expect(layers()[0]!.style.pointerEvents).not.toBe('none');
  });

  it('asks for no light under reduced motion', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    void aura.rise();
    expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();
    expect(layers()).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('leaves nothing over the app after a refused restart, or a second light', async () => {
    void aura.rise();
    void aura.rise();
    expect(layers()).toHaveLength(1);
    aura.fade();
    await vi.advanceTimersByTimeAsync(1000);
    expect(layers()).toHaveLength(0);
    aura.fade();
  });

  it('keeps the keys from the app until it is given back', () => {
    const typed = vi.fn();
    document.addEventListener('keydown', typed);
    const press = () => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    void aura.rise();
    expect(press()).toBe(true);
    expect(typed).not.toHaveBeenCalled();
    aura.fade();
    expect(press()).toBe(false);
    expect(typed).toHaveBeenCalledOnce();
    document.removeEventListener('keydown', typed);
  });

  it('starts at the button and ends past the farthest corner', () => {
    const reach = auraReach({ x: 900, y: 700 }, 960, 720);
    expect(reach).toBeGreaterThan(Math.hypot(900, 700));
    expect(auraRadius(0, reach)).toBe(0);
    expect(auraRadius(auraMs / 1000, reach)).toBe(reach);
    expect(auraReach({ x: 0, y: 0 }, 960, 720)).toBeGreaterThan(Math.hypot(960, 720));
  });

  it('stops scheduling frames after auraMs and releases the WebGL context on clear', async () => {
    const loseContext = vi.fn();
    const deleteBuffer = vi.fn();
    const deleteShader = vi.fn();
    const deleteProgram = vi.fn();
    const fakeGl = {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      LINK_STATUS: 3,
      ARRAY_BUFFER: 4,
      STATIC_DRAW: 5,
      FLOAT: 6,
      TRIANGLES: 7,
      createProgram: () => ({}),
      createShader: () => ({}),
      shaderSource: () => undefined,
      compileShader: () => undefined,
      attachShader: () => undefined,
      linkProgram: () => undefined,
      getProgramParameter: () => true,
      useProgram: () => undefined,
      createBuffer: () => ({}),
      bindBuffer: () => undefined,
      bufferData: () => undefined,
      getAttribLocation: () => 0,
      enableVertexAttribArray: () => undefined,
      vertexAttribPointer: () => undefined,
      getUniformLocation: () => ({}),
      uniform2f: () => undefined,
      uniform3fv: () => undefined,
      uniform1f: () => undefined,
      viewport: () => undefined,
      drawArrays: () => undefined,
      deleteBuffer,
      deleteShader,
      deleteProgram,
      getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext } : null),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeGl as never);
    const raf = vi.spyOn(window, 'requestAnimationFrame');

    const done = aura.rise();
    await vi.advanceTimersByTimeAsync(auraMs + 50);
    await done;

    const scheduledAfterDone = raf.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);
    expect(raf.mock.calls.length).toBe(scheduledAfterDone);

    aura.fade();
    await vi.advanceTimersByTimeAsync(500);
    expect(deleteBuffer).toHaveBeenCalledOnce();
    expect(deleteShader).toHaveBeenCalledTimes(2);
    expect(deleteProgram).toHaveBeenCalledOnce();
    expect(loseContext).toHaveBeenCalledOnce();
  });
});
