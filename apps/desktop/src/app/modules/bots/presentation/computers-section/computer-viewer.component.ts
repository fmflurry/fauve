import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { computerTypeMaxLength, type ComputerView, type ComputerActionInput } from '@fauve/shared';
import { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';
import { computerKey } from '@/modules/bots/core/rules/computer-input';
import { LiveScreen } from './live-screen';
import { screenshotPoint } from '@/modules/bots/core/rules/computer-use';

const keys: readonly {
  readonly label: string;
  readonly key: string;
  readonly modifiers?: readonly ('cmd' | 'shift' | 'alt' | 'ctrl')[];
}[] = [
  { label: 'Return', key: 'Return' },
  { label: 'Tab', key: 'Tab' },
  { label: 'Escape', key: 'Escape' },
  { label: 'Delete', key: 'BackSpace' },
  { label: '←', key: 'Left' },
  { label: '→', key: 'Right' },
  { label: '↑', key: 'Up' },
  { label: '↓', key: 'Down' },
  { label: '⌘ Space', key: 'space', modifiers: ['cmd'] },
  { label: '⌘ Tab', key: 'Tab', modifiers: ['cmd'] },
];

@Component({
  selector: 'fauve-computer-viewer',
  templateUrl: './computer-viewer.component.html',
  styleUrl: './computer-viewer.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ComputerViewer implements OnDestroy {
  protected readonly tr = translate;

  private readonly facade = inject(ComputersFacade);
  private readonly fullscreen = inject(FullscreenPort);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private stream?: LiveScreen;
  private secondaryPress = false;
  private drag?: { id: number; clicks: 1 | 2; x: number; y: number };
  private lastDown?: { time: number; x: number; y: number };
  private lastMove = 0;
  private wheelTimer?: ReturnType<typeof setTimeout>;
  private wheelAt = { x: 0, y: 0 };
  private clickTimer?: ReturnType<typeof setTimeout>;
  private waitingClick?: ComputerActionInput;
  private wheelX = 0;
  private wheelY = 0;

  readonly computer = input.required<ComputerView>();
  readonly screen = this.facade.screen;
  readonly busy = this.facade.busy;
  readonly message = this.facade.message;
  readonly failed = this.facade.failed;
  readonly live = signal<'off' | 'connecting' | 'on'>('off');
  readonly reason = signal('');
  readonly ready = computed(
    () => this.live() === 'on' || (this.live() === 'off' && !!this.screen()),
  );
  readonly full = signal(false);
  readonly auto = signal(false);
  readonly keyboard = signal(false);
  readonly hasText = signal(false);
  readonly showKeys = signal(false);
  readonly overflow = signal(false);
  readonly keys = keys;
  readonly maxLength = computerTypeMaxLength;

  constructor() {
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      if (dialog.showModal) dialog.showModal();
      else dialog.open = true;
      if (this.computer().liveDesktop) this.connect();
    });
    this.fullscreen
      .changes()
      .pipe(takeUntilDestroyed())
      .subscribe((active) => {
        if (!active) this.full.set(false);
        else if (this.full()) {
          // WebKit can place the fullscreen root above an already open modal.
          const dialog = this.dialog().nativeElement;
          dialog.close();
          dialog.showModal();
        }
      });
    effect((cleanup) => {
      if (this.failed()) {
        clearTimeout(this.clickTimer);
        this.waitingClick = undefined;
        this.auto.set(false);
        return;
      }
      if (!this.auto() || this.busy()) return;
      const timer = setInterval(() => {
        if (!document.hidden && !this.waitingClick) this.refresh();
      }, 2000);
      cleanup(() => clearInterval(timer));
    });
  }

  connect(): void {
    this.auto.set(false);
    this.reason.set('');
    this.lastDown = undefined;
    this.overflow.set(false);
    clearTimeout(this.clickTimer);
    this.waitingClick = undefined;
    this.wheelX = this.wheelY = 0;
    this.live.set('connecting');
    this.stream = new LiveScreen(
      this.canvas().nativeElement,
      () => this.live.set('on'),
      (reason) => this.snapshots(reason),
    );
    void this.stream.open(this.facade);
  }

  snapshots(reason = ''): void {
    this.stream?.close();
    clearTimeout(this.wheelTimer);
    this.wheelTimer = undefined;
    this.wheelX = this.wheelY = 0;
    this.stream = undefined;
    this.keyboard.set(false);
    this.drag = undefined;
    this.reason.set(reason);
    this.live.set('off');
    this.refresh();
  }

  ngOnDestroy(): void {
    clearTimeout(this.wheelTimer);
    this.stream?.close();
    clearTimeout(this.clickTimer);
    if (this.full()) this.fullscreen.exit();
    if (this.facade.selected()) this.facade.close();
  }

  close(): void {
    this.dialog().nativeElement.close?.();
    this.facade.close();
  }

  toggleFull(): void {
    this.full.update((value) => !value);
    if (this.full()) this.fullscreen.enter();
    else this.fullscreen.exit();
  }

  cancel(event: Event): void {
    event.preventDefault();
    if (this.full()) this.toggleFull();
    else this.close();
  }

  refresh(): void {
    this.facade.act({ kind: 'screenshot' });
  }

  private point(event: MouseEvent, image: HTMLImageElement | HTMLCanvasElement) {
    const shown = image instanceof HTMLCanvasElement ? image : this.screen();
    return (
      shown &&
      screenshotPoint(
        event.offsetX,
        event.offsetY,
        { width: image.clientWidth, height: image.clientHeight },
        shown,
      )
    );
  }

  private flushClick(): void {
    clearTimeout(this.clickTimer);
    if (this.waitingClick) {
      this.overflow.set(!this.facade.act(this.waitingClick));
      this.waitingClick = undefined;
    }
  }

  private send(action: ComputerActionInput): boolean {
    if (this.stream) return this.stream.send(action);
    this.flushClick();
    const sent = this.facade.act(action);
    this.overflow.set(!sent);
    return sent;
  }

  pointer(event: PointerEvent, image: HTMLImageElement | HTMLCanvasElement, mode: string): void {
    if (!event.isPrimary || !this.ready()) return;
    if (this.drag && this.drag.id !== event.pointerId) return;
    const at = this.point(event, image);
    if (!at) return;
    if (event.type === 'pointerdown') {
      image.focus({ preventScroll: true });
      // The press owns the gesture. A contextmenu can also fire during a drag.
      this.secondaryPress =
        event.button === 2 ||
        (event.button === 0 && event.ctrlKey && event.pointerType === 'mouse');
      if (this.secondaryPress) {
        this.lastDown = undefined;
        this.send({ kind: 'click', ...at, button: 'right', double: false });
        return;
      }
      if (!this.stream || event.button !== 0 || mode !== 'left') return;
      image.setPointerCapture(event.pointerId);
      this.lastMove = -Infinity;
      const last = this.lastDown;
      const double =
        last &&
        event.timeStamp - last.time < 400 &&
        Math.hypot(event.clientX - last.x, event.clientY - last.y) < 5;
      this.lastDown = double
        ? undefined
        : { time: event.timeStamp, x: event.clientX, y: event.clientY };
      this.drag = { id: event.pointerId, clicks: double ? 2 : 1, ...at };
      this.stream?.send({ kind: 'pointer', phase: 'down', clicks: this.drag.clicks, ...at });
    } else if (event.type === 'pointermove') {
      if (event.timeStamp - this.lastMove < 16) return;
      this.lastMove = event.timeStamp;
      if (this.drag) {
        this.drag = { ...this.drag, ...at };
        this.stream?.send({ kind: 'pointer', phase: 'drag', clicks: this.drag.clicks, ...at });
      } else if (event.pointerType === 'mouse') {
        this.stream?.send({ kind: 'move', ...at });
      }
    } else if (this.drag?.id === event.pointerId) {
      this.release(at);
    }
  }

  release(at: { x: number; y: number } | undefined = this.drag): void {
    if (!this.drag || !at) return;
    const { x, y, clicks } = this.drag;
    this.drag = undefined;
    // A quick drag can finish before the next throttled move.
    if (at.x !== x || at.y !== y) {
      this.stream?.send({ kind: 'pointer', phase: 'drag', clicks, x: at.x, y: at.y });
    }
    this.stream?.send({ kind: 'pointer', phase: 'up', clicks, x: at.x, y: at.y });
  }

  onScreen(event: MouseEvent, image: HTMLImageElement | HTMLCanvasElement, mode: string): void {
    event.preventDefault();
    event.stopPropagation();
    // Control may already be released when WebKit emits the trailing click.
    if (event.button !== 0 || this.secondaryPress || (this.stream && mode === 'left')) return;
    const at = this.point(event, image);
    if (!at) return;
    image.focus({ preventScroll: true });
    if (mode === 'move') {
      this.send({ kind: 'move', ...at });
      return;
    }
    const click: ComputerActionInput = {
      kind: 'click',
      ...at,
      button: mode === 'right' ? 'right' : 'left',
      double: mode === 'double',
    };
    // Wait briefly for a second mouse click so the Mac receives just one double-click.
    if (mode === 'left' && event.detail === 1) {
      this.flushClick();
      this.waitingClick = click;
      this.clickTimer = setTimeout(() => this.flushClick(), 260);
      return;
    }
    if (mode === 'left' && event.detail === 2 && this.waitingClick) {
      this.waitingClick = undefined;
      click.double = true;
    }
    this.send(click);
  }

  onWheel(event: WheelEvent, image: HTMLImageElement | HTMLCanvasElement): void {
    if (event.ctrlKey) return;
    event.preventDefault();
    const at = this.point(event, image);
    if (!at) return;
    if (this.stream) {
      const pixels = event.deltaMode === 0 ? 1 : event.deltaMode === 1 ? 40 : image.clientHeight;
      this.wheelX += event.deltaX * pixels;
      this.wheelY += event.deltaY * pixels;
      this.wheelAt = at;
      this.wheelTimer ??= setTimeout(() => {
        this.wheelTimer = undefined;
        const clamp = (n: number) => Math.max(-1500, Math.min(1500, Math.round(n)));
        this.stream?.send({
          kind: 'pixels',
          ...this.wheelAt,
          dx: clamp(this.wheelX),
          dy: clamp(this.wheelY),
        });
        this.wheelX = this.wheelY = 0;
      }, 16);
      return;
    }
    const scale = event.deltaMode === 0 ? 1 / 40 : event.deltaMode === 1 ? 1 : 10;
    this.wheelX += event.deltaX * scale;
    this.wheelY += event.deltaY * scale;
    const dx = Math.trunc(this.wheelX);
    const dy = Math.trunc(this.wheelY);
    this.wheelX -= dx;
    this.wheelY -= dy;
    const limit = (n: number) => Math.max(-10, Math.min(10, n));
    if (dx || dy) this.send({ kind: 'scroll', ...at, dx: limit(dx), dy: limit(dy) });
  }

  onKey(event: KeyboardEvent): void {
    const action = computerKey(event);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.stream || !event.repeat) this.send(action);
  }

  type(event: Event, field: HTMLInputElement): void {
    event.preventDefault();
    if (field.value && this.send({ kind: 'type', text: field.value })) {
      field.value = '';
      this.hasText.set(false);
    }
  }

  press(entry: (typeof keys)[number]): void {
    this.send({ kind: 'key', key: entry.key, modifiers: [...(entry.modifiers ?? [])] });
  }
}
