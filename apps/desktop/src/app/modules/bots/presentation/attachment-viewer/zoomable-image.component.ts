import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  canPan,
  canPullToClose,
  clampOffset,
  doubleTapZoom,
  fitScale,
  fitZoom,
  glideMinSpeed,
  glideStep,
  offImage,
  panBy,
  pullCloses,
  wheelFactor,
  zoomAt,
  zoomStep,
  zoomTo,
  type FitMode,
  type ImageZoom,
  type Point,
  type Size,
} from '@/modules/bots/core/rules/image-zoom';

const arrowStepPx = 60;
const wheelLinePx = 16;
const tapSlopPx = 10;
const doubleTapMs = 300;
const doubleTapSlopPx = 30;
const glideHoldMs = 80;

type Touch = {
  readonly id: number;
  readonly start: Point;
  readonly pullable: boolean;
  mode: 'tap' | 'pan' | 'pull';
  velocity: Point;
  last: { readonly at: Point; readonly time: number };
};

type WebKitGesture = Event & {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
};

@Component({
  selector: 'fauve-zoomable-image',
  templateUrl: './zoomable-image.component.html',
  styleUrl: './zoomable-image.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
})
export class ZoomableImage {
  protected readonly tr = translate;

  readonly src = input.required<string>();
  readonly alt = input.required<string>();
  readonly dismissed = output();

  private readonly stageRef = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly natural = signal<Size | null>(null);
  private readonly stage = signal<Size>({ width: 0, height: 0 });
  private readonly pointers = new Map<number, Point>();
  private gestureScale = 1;
  private readonly fitMode: FitMode =
    typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
      ? 'reading'
      : 'whole';
  private touch: Touch | null = null;
  private press: Point | null = null;
  private lastTap: { readonly at: Point; readonly time: number } | null = null;
  private doubleTapped = -Infinity;
  private glideFrame: number | null = null;

  readonly zoom = signal<ImageZoom>({ scale: 1, x: 0, y: 0, fitted: true });
  readonly failed = signal(false);
  readonly dragging = signal(false);
  readonly pull = signal(0);
  readonly percent = computed(() => Math.round(this.zoom().scale * 100));
  readonly pannable = computed(() => {
    const natural = this.natural();
    return natural !== null && canPan(this.zoom(), natural, this.stage());
  });
  readonly box = computed(() => {
    const natural = this.natural();
    const { scale, x, y } = this.zoom();
    return natural === null
      ? null
      : {
          width: natural.width * scale,
          height: natural.height * scale,
          transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y + this.pull()}px))`,
        };
  });
  readonly fade = computed(() => {
    const pull = this.pull();
    return pull === 0 ? null : Math.max(0.4, 1 - pull / 400);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopGlide());
    effect(() => {
      this.src();
      this.natural.set(null);
      this.failed.set(false);
    });
    effect((onCleanup) => {
      const stage = this.stageRef()?.nativeElement;
      if (stage === undefined) {
        return;
      }
      untracked(() => this.measure());
      if (typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver(() => this.measure());
      observer.observe(stage);
      onCleanup(() => observer.disconnect());
    });
  }

  loaded(event: Event): void {
    const image = event.target as HTMLImageElement;
    this.failed.set(false);
    this.natural.set({ width: image.naturalWidth, height: image.naturalHeight });
    this.measure();
    this.fit();
  }

  zoomIn(): void {
    this.zoomBy(zoomStep, { x: 0, y: 0 });
  }

  zoomOut(): void {
    this.zoomBy(1 / zoomStep, { x: 0, y: 0 });
  }

  fit(): void {
    this.stopGlide();
    const natural = this.natural();
    if (natural !== null) {
      this.zoom.set(fitZoom(natural, this.stage(), this.fitMode));
    }
  }

  actualSize(at: Point = { x: 0, y: 0 }): void {
    this.stopGlide();
    const natural = this.natural();
    if (natural !== null) {
      this.zoom.update((zoom) => zoomTo(zoom, 1, at, natural, this.stage()));
    }
  }

  wheel(event: WheelEvent): void {
    event.preventDefault();
    const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? wheelLinePx : 1;
    const pages = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.stage().height : 1;
    this.zoomBy(wheelFactor(event.deltaY * lines * pages, event.ctrlKey), this.at(event));
  }

  gestureStart(event: Event): void {
    event.preventDefault();
    this.gestureScale = 1;
  }

  gestureChange(event: Event): void {
    event.preventDefault();
    const gesture = event as WebKitGesture;
    const factor = gesture.scale / this.gestureScale;
    this.gestureScale = gesture.scale;
    if (this.pointers.size < 2 && Number.isFinite(factor) && factor > 0) {
      this.zoomBy(factor, this.at(gesture));
    }
  }

  doubleClick(event: MouseEvent): void {
    const natural = this.natural();
    if (natural === null || event.timeStamp - this.doubleTapped < 600) {
      return;
    }
    if (!this.zoom().fitted) {
      this.fit();
      return;
    }
    const target = fitScale(natural, this.stage()) < 1 ? 1 : 2;
    this.zoom.update((zoom) => zoomTo(zoom, target, this.at(event), natural, this.stage()));
  }

  pointerDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    this.stopGlide();
    try {
      this.stageRef()?.nativeElement.setPointerCapture?.(event.pointerId);
    } catch {
      // A pointer the browser no longer knows; the stage still hears it while it is over it.
    }
    const at = this.at(event);
    this.pointers.set(event.pointerId, at);
    this.press = event.pointerType === 'mouse' ? at : null;
    if (event.pointerType !== 'mouse') {
      const natural = this.natural();
      this.touch =
        this.pointers.size === 1
          ? {
              id: event.pointerId,
              start: at,
              pullable:
                natural !== null &&
                canPullToClose(this.zoom(), natural, this.stage(), this.fitMode),
              mode: 'tap',
              velocity: { x: 0, y: 0 },
              last: { at, time: event.timeStamp },
            }
          : null;
      this.pull.set(0);
    }
    this.dragging.set(this.pannable() || this.pointers.size > 1);
  }

  pointerMove(event: PointerEvent): void {
    const natural = this.natural();
    const before = this.pointers.get(event.pointerId);
    if (natural === null || before === undefined) {
      return;
    }
    if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
      this.pointerUp(event);
      return;
    }
    const others = [...this.pointers].filter(([id]) => id !== event.pointerId);
    const now = this.at(event);
    this.pointers.set(event.pointerId, now);
    const other = others[0]?.[1];
    const touch = this.touch?.id === event.pointerId ? this.touch : null;
    if (touch !== null && other === undefined && this.followFinger(touch, now, event.timeStamp)) {
      return;
    }
    if (other === undefined) {
      this.zoom.update((zoom) =>
        panBy(zoom, { x: now.x - before.x, y: now.y - before.y }, natural, this.stage()),
      );
      return;
    }
    const spread = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
    const was = spread(before, other);
    const factor = was === 0 ? 1 : spread(now, other) / was;
    const middle = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
    const moved = { x: (now.x - before.x) / 2, y: (now.y - before.y) / 2 };
    this.zoom.update((zoom) =>
      panBy(zoomAt(zoom, factor, middle, natural, this.stage()), moved, natural, this.stage()),
    );
  }

  pointerUp(event: PointerEvent): void {
    const known = this.pointers.has(event.pointerId);
    this.pointers.delete(event.pointerId);
    this.dragging.set(this.pointers.size > 0);
    if (event.pointerType === 'mouse') {
      const press = this.press;
      this.press = null;
      if (known && press !== null && event.type === 'pointerup') {
        this.clicked(press, this.at(event));
      }
      return;
    }
    const touch = this.touch;
    if (!known || touch?.id !== event.pointerId) {
      return;
    }
    this.touch = null;
    const lifted = event.type === 'pointerup';
    if (touch.mode === 'pull') {
      const still = event.timeStamp - touch.last.time > glideHoldMs;
      if (lifted && pullCloses(this.pull(), still ? 0 : touch.velocity.y)) {
        this.dismissed.emit();
        return;
      }
      this.pull.set(0);
    } else if (touch.mode === 'tap') {
      if (lifted) {
        this.tap(touch.start, event.timeStamp);
      }
    } else if (lifted && event.timeStamp - touch.last.time <= glideHoldMs) {
      this.glide(touch.velocity);
    }
  }

  key(event: Event): void {
    if (
      !(event instanceof KeyboardEvent) ||
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    ) {
      return;
    }
    const arrows: Readonly<Record<string, Point>> = {
      ArrowLeft: { x: arrowStepPx, y: 0 },
      ArrowRight: { x: -arrowStepPx, y: 0 },
      ArrowUp: { x: 0, y: arrowStepPx },
      ArrowDown: { x: 0, y: -arrowStepPx },
    };
    const arrow = arrows[event.key];
    const natural = this.natural();
    if (arrow !== undefined) {
      if (event.target === this.stageRef()?.nativeElement && natural !== null) {
        event.preventDefault();
        this.zoom.update((zoom) => panBy(zoom, arrow, natural, this.stage()));
      }
      return;
    }
    const actions: Readonly<Record<string, () => void>> = {
      '+': () => this.zoomIn(),
      '=': () => this.zoomIn(),
      '-': () => this.zoomOut(),
      _: () => this.zoomOut(),
      '0': () => this.fit(),
      '1': () => this.actualSize(),
    };
    const action = actions[event.key];
    if (action !== undefined) {
      event.preventDefault();
      action();
    }
  }

  private followFinger(touch: Touch, now: Point, time: number): boolean {
    const dx = now.x - touch.start.x;
    const dy = now.y - touch.start.y;
    if (touch.mode === 'tap') {
      if (Math.hypot(dx, dy) <= tapSlopPx) {
        return true;
      }
      touch.mode = touch.pullable && dy > Math.abs(dx) ? 'pull' : 'pan';
    }
    const ms = time - touch.last.time;
    if (ms > 0) {
      const speed = { x: (now.x - touch.last.at.x) / ms, y: (now.y - touch.last.at.y) / ms };
      touch.velocity = {
        x: speed.x * 0.8 + touch.velocity.x * 0.2,
        y: speed.y * 0.8 + touch.velocity.y * 0.2,
      };
    }
    touch.last = { at: now, time };
    if (touch.mode === 'pull') {
      this.pull.set(Math.max(0, dy));
      return true;
    }
    return false;
  }

  private clicked(press: Point, at: Point): void {
    const natural = this.natural();
    if (
      natural !== null &&
      Math.hypot(at.x - press.x, at.y - press.y) <= tapSlopPx &&
      offImage(this.zoom(), natural, at)
    ) {
      this.dismissed.emit();
    }
  }

  private tap(at: Point, time: number): void {
    const last = this.lastTap;
    const near = last !== null && Math.hypot(at.x - last.at.x, at.y - last.at.y) <= doubleTapSlopPx;
    if (last === null || !near || time - last.time > doubleTapMs) {
      this.lastTap = { at, time };
      return;
    }
    this.lastTap = null;
    this.doubleTapped = time;
    const natural = this.natural();
    if (natural !== null) {
      this.zoom.update((zoom) => doubleTapZoom(zoom, at, natural, this.stage(), this.fitMode));
    }
  }

  private glide(start: Point): void {
    if (
      typeof requestAnimationFrame !== 'function' ||
      Math.hypot(start.x, start.y) < glideMinSpeed
    ) {
      return;
    }
    let velocity = start;
    let last: number | null = null;
    const step = (time: number): void => {
      this.glideFrame = null;
      const natural = this.natural();
      if (natural === null) {
        return;
      }
      const ms = last === null ? 16 : Math.min(48, Math.max(0, time - last));
      last = time;
      const next = glideStep(velocity, ms);
      velocity = next.velocity;
      const before = this.zoom();
      const after = panBy(before, next.by, natural, this.stage());
      this.zoom.set(after);
      if (after !== before && Math.hypot(velocity.x, velocity.y) >= glideMinSpeed) {
        this.glideFrame = requestAnimationFrame(step);
      }
    };
    this.glideFrame = requestAnimationFrame(step);
  }

  private stopGlide(): void {
    if (this.glideFrame !== null) {
      cancelAnimationFrame(this.glideFrame);
      this.glideFrame = null;
    }
  }

  private zoomBy(factor: number, at: Point): void {
    this.stopGlide();
    const natural = this.natural();
    if (natural !== null) {
      this.zoom.update((zoom) => zoomAt(zoom, factor, at, natural, this.stage()));
    }
  }

  private at(event: { readonly clientX: number; readonly clientY: number }): Point {
    const rect = this.stageRef()?.nativeElement.getBoundingClientRect() ?? new DOMRect();
    return {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    };
  }

  private measure(): void {
    const stage = this.stageRef()?.nativeElement;
    if (stage === undefined) {
      return;
    }
    const size = { width: stage.clientWidth, height: stage.clientHeight };
    this.stage.set(size);
    const natural = this.natural();
    if (natural !== null) {
      this.zoom.update((zoom) =>
        zoom.fitted ? fitZoom(natural, size, this.fitMode) : clampOffset(zoom, natural, size),
      );
    }
  }
}
