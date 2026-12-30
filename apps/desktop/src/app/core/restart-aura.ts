import { DestroyRef, Injectable, inject } from '@angular/core';
import { auraFragment, auraStray, auraVertex } from './restart-aura.shader';

/** The light goes from the button to the farthest corner in this time. */
export const auraMs = 1800;
/** Without the light, the app only dims for this long. */
export const dimMs = 260;

const maxPixels = 2_200_000;

type Point = { readonly x: number; readonly y: number };

/**
 * The light that leaves the restart button and turns the app to stone on its way to the opposite
 * corner. Installing an update blocks the window, so this plays before it, never during it.
 */
@Injectable({ providedIn: 'root' })
export class RestartAura {
  private layer?: HTMLCanvasElement;
  private releaseGl?: () => void;
  private frame = 0;
  private keys?: AbortController;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  /** Resolves once the light has crossed the whole app, which then stays covered. */
  rise(from?: Element): Promise<void> {
    return this.play('rise', heart(from));
  }

  /** Run the same light backwards, from the top left down to the update notice. */
  reveal(): Promise<void> {
    return this.play('reveal', { x: window.innerWidth, y: window.innerHeight });
  }

  private async play(direction: 'rise' | 'reveal', origin: Point): Promise<void> {
    this.clear();
    const layer = document.createElement('canvas');
    layer.className = 'restart-aura';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;z-index:1100;cursor:default;' +
      'color:var(--accent);border:0 solid var(--bg);-webkit-app-region:no-drag';
    document.body.append(layer);
    this.layer = layer;
    const reveal = direction === 'reveal';
    if (reveal) {
      layer.style.pointerEvents = 'none';
    } else {
      // Only a window about to close should take the clicks and keys.
      this.keys = new AbortController();
      window.addEventListener('keydown', swallow, { capture: true, signal: this.keys.signal });
    }

    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const drawn = still ? null : painter(layer, origin);
    const paint = drawn?.paint ?? null;
    this.releaseGl = drawn?.dispose;
    if (!paint) {
      layer.style.background = 'var(--bg)';
      layer.animate?.([{ opacity: 0 }, { opacity: 1 }], {
        duration: dimMs,
        direction: reveal ? 'reverse' : 'normal',
        fill: 'forwards',
      });
    } else {
      const start = performance.now();
      const draw = (): void => {
        const elapsed = performance.now() - start;
        const remaining = Math.max(0, auraMs - elapsed);
        paint((reveal ? remaining : elapsed) / 1000);
        // Let the last spark die out at the corner.
        if (reveal && remaining < dimMs) layer.style.opacity = String(remaining / dimMs);
        if (elapsed < auraMs) {
          this.frame = requestAnimationFrame(draw);
        } else {
          this.frame = 0;
        }
      };
      draw();
    }
    // A timer, not the last frame: a hidden window draws none, and must still restart.
    await wait(paint ? auraMs : dimMs);
    if (reveal && this.layer === layer) this.clear();
  }

  /** Gives the app back when the restart is refused after all. */
  fade(): void {
    const layer = this.layer;
    if (!layer?.animate) return this.clear();
    if (layer.style.pointerEvents === 'none') return;
    layer.style.pointerEvents = 'none';
    this.keys?.abort();
    const leaving = layer.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 420,
      easing: 'ease-out',
      fill: 'forwards',
    });
    leaving.onfinish = () => {
      if (this.layer === layer) this.clear();
    };
  }

  private clear(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.keys?.abort();
    this.releaseGl?.();
    this.releaseGl = undefined;
    if (this.layer) {
      this.layer.width = 0;
      this.layer.height = 0;
      this.layer.remove();
      this.layer = undefined;
    }
  }
}

const swallow = (event: Event): void => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The middle of the button, or the corner where the update notice sits. */
function heart(from?: Element): Point {
  const box = from?.getBoundingClientRect();
  return box && box.width > 0
    ? { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    : { x: window.innerWidth - 60, y: window.innerHeight - 40 };
}

/** Where the front is: it wakes slowly, then runs. Past the corner it goes on, and its trail fades. */
export function auraRadius(seconds: number, reach: number): number {
  return ((seconds * 1000) / auraMs) ** 1.7 * reach;
}

/** From the button to where every part of the front has passed the farthest corner. */
export function auraReach(from: Point, width: number, height: number): number {
  const x = Math.max(from.x, width - from.x);
  const y = Math.max(from.y, height - from.y);
  return Math.hypot(x, y) + auraStray;
}

function rgb(color: string): [number, number, number] {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return [r / 255, g / 255, b / 255];
}

/** Draws the light at a given second, or null where the web view has no WebGL. */
function painter(
  layer: HTMLCanvasElement,
  from: Point,
): { paint: (seconds: number) => void; dispose: () => void } | null {
  const gl = layer.getContext('webgl', { antialias: false, premultipliedAlpha: true });
  const program = gl?.createProgram();
  if (!gl || !program) return null;
  const shaders: WebGLShader[] = [];
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, auraVertex],
    [gl.FRAGMENT_SHADER, auraFragment],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    shaders.push(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'aCorner');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

  const at = (name: string) => gl.getUniformLocation(program, name);
  const [size, ratio, radius, time] = [at('uSize'), at('uRatio'), at('uRadius'), at('uTime')];
  const paint = getComputedStyle(layer);
  gl.uniform2f(at('uFrom'), from.x, from.y);
  gl.uniform3fv(at('uGlow'), rgb(paint.color));
  gl.uniform3fv(at('uStone'), rgb(paint.borderTopColor));

  return {
    paint: (seconds) => {
      const { clientWidth: width, clientHeight: height } = layer;
      const scale = Math.min(devicePixelRatio, 1.5, Math.sqrt(maxPixels / (width * height)));
      const wide = Math.round(width * scale);
      const high = Math.round(height * scale);
      if (layer.width !== wide || layer.height !== high) {
        layer.width = wide;
        layer.height = high;
        gl.viewport(0, 0, layer.width, layer.height);
      }
      gl.uniform2f(size, width, height);
      gl.uniform1f(ratio, scale);
      gl.uniform1f(radius, auraRadius(seconds, auraReach(from, width, height)));
      gl.uniform1f(time, seconds);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose: () => {
      if (buffer) gl.deleteBuffer(buffer);
      for (const shader of shaders) gl.deleteShader(shader);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
