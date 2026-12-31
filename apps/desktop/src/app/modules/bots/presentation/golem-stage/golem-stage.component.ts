import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
  untracked,
  viewChildren,
} from '@angular/core';
import type { MascotAppearance } from '@fauve/shared';
import { translate } from '@/core/i18n';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import type { WorkProp } from '../../core/rules/companion-activity';
import type { GolemMood } from '@/modules/bots/core/rules/companion';
import type { GolemScene } from './engine/golem-scene';
import { qualityOf } from './engine/grades';
import type { Part } from './engine/play';
import {
  FramePace,
  apart,
  drawnByProcessor,
  easeFrame,
  farFrom,
  seenAt,
  shiftTo,
  stageFrame,
  type Spot,
  type StageFrame,
} from './stage-frame';
import { Glide, glideMs } from './stage-glide';

export type StageSpark = {
  readonly id: string;
  readonly color: string;
  readonly waiting: boolean;
  /** Follows its light around the golem. */
  readonly label: string;
};

type Place = { readonly x: number; readonly y: number };
/** A press on the canvas, from the moment it starts. */
type Hand = {
  readonly pointer: number;
  /** In pixels of the window: the stage may change size under a finger that keeps still. */
  readonly from: Place;
  readonly light: string | null;
  readonly part: Part | null;
  moved: boolean;
};

const taggedMax = 4;
/** A press that moves less than this is a tap. */
const tapPx = 6;
/** How long nothing has moved before the golem rests. Its arms are down by then. */
const calmMs = 2200;
/** On a touch screen: the scene is drawn at 60 pictures a second at most on a 60 or 120 Hz screen. */
const touchGapMs = 14;
/** How long a page keeps moving after the finger that threw it, and how long a scroll holds. */
const thrownMs = 2000;
const scrollMs = 140;
/** How long a page that has just opened keeps finding its place. */
const settleMs = 200;
/** Between two pictures of other golems, so the page has its frames back. */
const restMs = 500;

/** The golem itself, alive, on a canvas that covers its host. */
@Component({
  selector: 'fauve-golem-stage',
  imports: [BotAvatar],
  host: { '[attr.aria-busy]': 'previewing()' },
  template: `
    <canvas
      #canvas
      aria-hidden="true"
      [class.lit]="lit()"
      [class.pending]="previewing()"
      [style.cursor]="cursor()"
      (pointerdown)="take($event)"
      (pointerup)="leave($event)"
      (pointercancel)="leave($event)"
      (lostpointercapture)="leave($event)"
      (pointerleave)="hover(null)"
    ></canvas>
    @if (tags()) {
      <div class="tags" aria-hidden="true">
        @for (spark of tagged(); track spark.id) {
          <span
            #tag
            [attr.data-spark]="spark.id"
            [style.--tag]="spark.color"
            (click)="chosen.emit(spark.id)"
            >{{ spark.label }}</span
          >
        }
      </div>
    }
    @if (broken() || (previewing() && !rubble())) {
      <div
        [class.flat]="broken()"
        [class.skeleton]="previewing()"
        [class.rubble]="rubble()"
        [style.left.%]="spot().x * 100"
        [style.top.%]="spot().y * 100"
        [style.width]="
          'min(' +
          spot().wide * 60 +
          'vw, var(--visual-height, 100vh) * ' +
          spot().tall * 0.92 +
          ')'
        "
      >
        <fauve-bot-avatar
          [botId]="'companion'"
          [appearance]="look()"
          [alive]="broken()"
          [busy]="broken() && mood() === 'working'"
        />
        @if (previewing()) {
          <span role="status">{{ tr('Loading…') }}</span>
        }
      </div>
    }
  `,
  styleUrl: './golem-stage.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GolemStage {
  readonly look = input.required<MascotAppearance>();
  readonly mood = input<GolemMood>('idle');
  readonly prop = input<WorkProp | null>(null);
  /** The golem is on the telephone. */
  readonly phone = input(false);
  readonly spot = input<Spot>({ x: 0.5, y: 0.5, tall: 0.7, wide: 0.9 });
  readonly sparks = input<readonly StageSpark[]>([]);
  readonly tags = input(false);
  /** A pile of stones, before anyone woke it. */
  readonly rubble = input(false);
  /** How loud the golem speaks, 0 to 1. Null lets it mouth along by itself. */
  readonly loudness = input<() => number | null>(() => null);
  /** Asks for one picture of the golem, at a moment when nothing moves. */
  readonly portrait = input(false);
  /** Only draw requested portraits while a conversation has the whole panel. */
  readonly resting = input(false);
  /** Another golem to picture, when nothing moves either. */
  readonly sitter = input<MascotAppearance | null>(null);
  /** The owner pointed at the light of a job. */
  readonly chosen = output<string>();
  readonly portrayed = output<string>();
  readonly sketched = output<{
    readonly look: MascotAppearance;
    readonly picture: string | null;
  }>();
  /** The last stone is in place. */
  readonly woke = output<void>();

  protected readonly tr = translate;
  protected readonly lit = signal(false);
  private readonly appearance = computed(() => this.look(), {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  private readonly painted = signal<MascotAppearance | null>(null);
  protected readonly previewing = computed(
    () => !this.broken() && this.painted() !== this.appearance(),
  );
  private preparing = false;
  private sizes: ResizeObserver | null = null;
  protected readonly cursor = signal<'grab' | 'grabbing' | 'pointer' | null>(null);
  protected readonly broken = signal(false);
  protected readonly tagged = computed(() => this.sparks().slice(0, taggedMax));
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly labels = viewChildren<ElementRef<HTMLElement>>('tag');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly scene = signal<GolemScene | null>(null);
  private readonly destroy = inject(DestroyRef);
  private readonly calm =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly touch =
    typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  private readonly pace = new FramePace();
  private size = { width: 1, height: 1 };
  private gone = false;
  private loop = 0;
  private last = 0;
  private stirred = 0;
  /** Until then the scene leaves the graphics card to the page. */
  private held = 0;
  private touched = 0;
  private sketchedAt = 0;
  private lastInput = 0;
  private wasAwake = true;
  private hand: Hand | null = null;

  constructor() {
    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      const pull = (event: PointerEvent): void => this.pull(event);
      const keep = (event: TouchEvent): void => this.keep(event);
      // Outside of Angular's listeners, so a moving pointer does not check the page again.
      canvas.addEventListener('pointermove', pull, { passive: true });
      canvas.addEventListener('touchstart', keep, { passive: false });
      this.destroy.onDestroy(() => {
        canvas.removeEventListener('pointermove', pull);
        canvas.removeEventListener('touchstart', keep);
      });
      void this.raise();
    });
    effect((onCleanup) => {
      const scene = this.scene();
      if (!scene || this.broken()) return;
      const look = this.appearance();
      this.preparing = true;
      // Leave one paint for the pressed choice and silhouette. A newer edit cancels this one.
      let cancelled = false;
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(async () => {
          try {
            await scene.setLook(look);
            if (cancelled) return;
            this.preparing = false;
            this.stir();
          } catch {
            if (!cancelled) this.fallback();
          }
        });
      });
      onCleanup(() => {
        cancelled = true;
        cancelAnimationFrame(frame);
      });
    });
    effect(() => {
      this.scene()?.setPhone(this.phone());
      this.scene()?.setMood(this.mood(), this.prop());
      this.stir();
    });
    effect(() => {
      this.scene()?.setSparks(this.sparks());
      this.stir();
    });
    effect(() => {
      const scene = this.scene();
      const rubble = this.rubble();
      if (scene === null) return;
      if (rubble) {
        scene.scatter();
      } else if (!this.wasAwake) {
        scene.awaken();
      }
      this.stir();
    });
    // The owner may wake the golem before the engine has arrived: the pile was there all the same.
    effect(() => {
      if (this.rubble()) this.wasAwake = false;
    });
    effect(() => {
      this.spot();
      this.stir();
    });
    effect(() => {
      const look = this.sitter();
      if (this.broken() && look !== null) {
        untracked(() => this.sketched.emit({ look, picture: null }));
      }
    });
    effect(() => {
      if (!this.broken()) return;
      if (!this.rubble() && !this.wasAwake) {
        this.wasAwake = true;
        this.woke.emit();
      }
    });
    this.destroy.onDestroy(() => {
      this.gone = true;
      cancelAnimationFrame(this.loop);
      this.scene()?.dispose();
    });
  }

  protected take(event: PointerEvent): void {
    const scene = this.scene();
    if (scene === null || this.broken() || this.hand !== null) return;
    // With Control, a click on a Mac opens a menu, which keeps the release for itself.
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey) return;
    const at = this.placeOf(event);
    const light = this.lightAt(scene, at);
    const part = light === null ? scene.partAt(at.x, at.y) : null;
    if (light === null && part === null) return;
    this.canvas().nativeElement.setPointerCapture(event.pointerId);
    const from = { x: event.clientX, y: event.clientY };
    this.hand = { pointer: event.pointerId, from, light, part, moved: false };
    if (part !== null) this.cursor.set('grabbing');
    this.stir();
  }

  private pull(event: PointerEvent): void {
    const { hand } = this;
    if (hand === null) {
      if (event.pointerType === 'mouse') this.hover(event);
      return;
    }
    if (event.pointerId !== hand.pointer) return;
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      // The button came up where nobody could tell.
      this.leave(event);
      const canvas = this.canvas().nativeElement;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      return;
    }
    const x = event.clientX - hand.from.x;
    const y = event.clientY - hand.from.y;
    if (!hand.moved) {
      if (Math.hypot(x, y) < tapPx) return;
      hand.moved = true;
      if (hand.part !== null) this.scene()?.grab();
    }
    if (hand.part === null) return;
    this.scene()?.drag(x / this.size.height, y / this.size.height);
    this.stir();
  }

  protected leave(event: PointerEvent): void {
    const { hand } = this;
    if (hand === null || event.pointerId !== hand.pointer) return;
    this.hand = null;
    this.stir();
    if (hand.moved) {
      if (hand.part !== null) this.scene()?.release();
    } else if (event.type === 'pointerup') {
      if (hand.light !== null) this.chosen.emit(hand.light);
      else if (hand.part !== null) this.scene()?.touch(hand.part);
    }
    this.hover(event.pointerType === 'mouse' ? event : null);
  }

  /** A finger on the golem moves the golem, not the page. */
  private keep(event: TouchEvent): void {
    const scene = this.scene();
    const finger = event.touches[0];
    if (scene === null || this.broken() || event.touches.length !== 1 || !finger) return;
    const at = this.placeOf(finger);
    if (this.lightAt(scene, at) ?? scene.partAt(at.x, at.y)) event.preventDefault();
  }

  /** What the mouse is over, before it takes anything. */
  protected hover(event: PointerEvent | null): void {
    const scene = this.scene();
    if (scene === null || this.hand !== null) return;
    if (this.broken()) {
      this.cursor.set(null);
      return;
    }
    const at = event === null ? null : this.placeOf(event);
    const light = at !== null && this.lightAt(scene, at) !== null;
    const golem = at !== null && !light && scene.partAt(at.x, at.y) !== null;
    this.cursor.set(light ? 'pointer' : golem ? 'grab' : null);
    scene.notice(golem);
  }

  /** On the canvas, 0 to 1 from its top left. */
  private placeOf(event: { readonly clientX: number; readonly clientY: number }): Place {
    const box = this.host.nativeElement.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / this.size.width,
      y: (event.clientY - box.top) / this.size.height,
    };
  }

  /** The job whose light is under the hand. One that passes behind the golem is out of reach. */
  private lightAt(scene: GolemScene, at: Place): string | null {
    const { width, height } = this.size;
    const reach = this.touch ? 30 : 20;
    const near = scene
      .jobAnchors()
      .filter(({ behind }) => !behind || scene.partAt(at.x, at.y) === null)
      .map(({ id, x, y }) => ({ id, far: Math.hypot((x - at.x) * width, (y - at.y) * height) }))
      .filter(({ far }) => far < reach)
      .sort((one, other) => one.far - other.far);
    return near[0]?.id ?? null;
  }

  /** Motion worth every frame the screen can show. */
  private stir(): void {
    this.stirred = performance.now();
  }

  private fallback(): void {
    this.sizes?.disconnect();
    this.sizes = null;
    cancelAnimationFrame(this.loop);
    this.loop = 0;
    const current = this.scene();
    if (current !== null) {
      this.scene.set(null);
      try {
        current.dispose();
      } catch {
        // A lost WebGL context can throw while releasing resources.
      }
    }
    this.lit.set(false);
    this.broken.set(true);
  }

  private async raise(): Promise<void> {
    let scene: GolemScene;
    try {
      const { GolemScene: Scene } = await import('./engine/golem-scene');
      if (this.gone) return;
      scene = new Scene(this.canvas().nativeElement, {
        quality: qualityOf({
          touch: this.touch,
          cores: navigator.hardwareConcurrency,
          memory: (navigator as { deviceMemory?: number }).deviceMemory,
        }),
        calm: this.calm,
      });
      if (drawnByProcessor(scene.drawnBy)) {
        scene.dispose();
        this.broken.set(true);
        return;
      }
    } catch {
      this.broken.set(true);
      return;
    }
    this.scene.set(scene);
    this.watch(scene);
  }

  private watch(scene: GolemScene): void {
    const canvas = this.canvas().nativeElement;
    const fit = (): void => {
      const { clientWidth, clientHeight } = this.host.nativeElement;
      if (clientWidth === 0 || clientHeight === 0) return;
      this.size = { width: clientWidth, height: clientHeight };
      scene.resize(clientWidth, clientHeight, devicePixelRatio * this.pace.scale);
      this.stir();
    };
    const sizes = new ResizeObserver(() => {
      fit();
      // A canvas that changes size is empty until something is drawn on it.
      if (this.lit() && !this.previewing()) scene.render(0);
    });
    this.sizes = sizes;
    sizes.observe(this.host.nativeElement);
    let pointer: PointerEvent | null = null;
    const look = (event: PointerEvent): void => {
      pointer = event;
      this.lastInput = performance.now();
      // Follow the pointer over menus at the resting rate. Direct interaction
      // with the canvas still gets every frame, including shadows and reflections.
      if (!this.touch && event.target === canvas) this.stir();
    };
    const followPointer = (event: PointerEvent): void => {
      const box = this.host.nativeElement.getBoundingClientRect();
      const { x, y } = this.spot();
      const reach = Math.max(260, box.width * 0.35);
      scene.setPointer(
        Math.tanh((event.clientX - box.left - box.width * x) / reach),
        -Math.tanh((event.clientY - box.top - box.height * y) / reach),
      );
    };
    const finger = (): void => {
      // A finger that holds the golem throws no page.
      if (this.hand !== null) return;
      this.touched = performance.now();
    };
    const scrolled = (): void => {
      const now = performance.now();
      if (now - this.touched < thrownMs) this.held = Math.max(this.held, now + scrollMs);
    };
    const lost = (event: Event): void => {
      event.preventDefault();
      this.fallback();
    };
    const typing = (): void => {
      this.lastInput = performance.now();
    };
    const startLoop = (): void => {
      if (this.gone || this.broken() || this.loop !== 0) return;
      this.last = 0;
      this.loop = requestAnimationFrame(draw);
    };
    const pauseLoop = (): void => {
      if (this.loop === 0) return;
      cancelAnimationFrame(this.loop);
      this.loop = 0;
    };
    const visibility = (): void => {
      if (document.visibilityState === 'hidden') {
        pauseLoop();
      } else {
        this.stir();
        startLoop();
      }
    };
    addEventListener('pointermove', look, { passive: true });
    addEventListener('keydown', typing, { passive: true });
    addEventListener('input', typing, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    canvas.addEventListener('webglcontextlost', lost);
    if (this.touch) {
      addEventListener('touchmove', finger, { passive: true });
      document.addEventListener('scroll', scrolled, { passive: true, capture: true });
    }
    this.destroy.onDestroy(() => {
      sizes.disconnect();
      removeEventListener('pointermove', look);
      removeEventListener('keydown', typing);
      removeEventListener('input', typing);
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('webglcontextlost', lost);
      removeEventListener('touchmove', finger);
      document.removeEventListener('scroll', scrolled, { capture: true });
    });
    fit();
    const glide = new Glide(canvas);
    let frame = stageFrame(this.spot(), this.size);
    scene.setFrame(frame.x, frame.y, frame.distance);
    let settled = 0;
    const glides = (goal: StageFrame, now: number): boolean => {
      if (!this.touch || this.calm || !this.lit() || this.previewing()) return false;
      return farFrom(frame, goal) || (now < settled && apart(frame, goal) > 0.002);
    };
    const draw = (now: number): void => {
      this.loop = 0;
      if (this.gone || this.broken() || document.visibilityState === 'hidden') return;
      this.loop = requestAnimationFrame(draw);
      if (this.resting() && !this.portrait() && !this.sitter()) {
        this.last = 0;
        return;
      }
      if (this.preparing) return;
      const goal = stageFrame(this.spot(), this.size);
      if (glides(goal, now)) {
        if (farFrom(frame, goal)) settled = now + settleMs;
        const from = shiftTo(seenAt(frame, glide.shift, this.size), goal, this.size);
        frame = goal;
        scene.setFrame(frame.x, frame.y, frame.distance);
        scene.render(0);
        // They come back where the golem stands once it is there.
        for (const { nativeElement: label } of this.labels()) {
          label.style.opacity = '0';
          label.classList.remove('near');
        }
        glide.start(from);
        // Its stones do not stop in the air: until it is whole, it is drawn on the way too.
        if (scene.awake || this.rubble()) this.held = now + glideMs;
      }
      if (now < this.held) {
        this.last = now;
        return;
      }
      const awake = scene.awake;
      const busy =
        now - this.stirred < calmMs || !awake || scene.leaping || this.mood() === 'speaking';
      const gap = busy ? (this.touch ? touchGapMs : 0) : this.calm ? 400 : 30;
      if (now - this.last < gap) return;
      if (pointer !== null) {
        followPointer(pointer);
        pointer = null;
      }
      const delta = this.last === 0 ? 0.016 : (now - this.last) / 1000;
      this.last = now;
      frame = easeFrame(frame, goal, this.calm ? 1 : delta);
      scene.setFrame(frame.x, frame.y, frame.distance);
      if (busy && this.pace.adapts(delta)) fit();
      scene.setVoice(this.mood() === 'speaking' ? (this.loudness()() ?? murmur(now)) : 0);
      try {
        scene.render(delta, !busy);
      } catch {
        this.fallback();
        return;
      }
      if (this.previewing()) this.painted.set(this.appearance());
      this.follow(scene);
      // Carving a golem holds the page for a moment, which a key pressed then would feel.
      const still = !busy && now - this.lastInput > calmMs;
      const picture = still && this.portrait() ? scene.portrait() : null;
      if (picture !== null) this.portrayed.emit(picture);
      const sitter =
        picture === null && still && now - this.sketchedAt > restMs ? this.sitter() : null;
      if (sitter !== null) {
        this.sketchedAt = now;
        this.sketched.emit({ look: sitter, picture: sketchOf(scene, sitter) });
      }
      if (!this.lit()) this.lit.set(true);
      if (awake && !this.wasAwake && !this.rubble()) {
        this.wasAwake = true;
        this.woke.emit();
      }
    };
    if (document.visibilityState !== 'hidden') {
      startLoop();
    }
  }

  private follow(scene: GolemScene): void {
    const labels = this.labels();
    if (labels.length === 0) return;
    const at = new Map(scene.jobAnchors().map((anchor) => [anchor.id, anchor]));
    for (const { nativeElement: label } of labels) {
      const anchor = at.get(label.dataset['spark'] ?? '');
      if (anchor === undefined) {
        label.style.opacity = '0';
        label.classList.remove('near');
        continue;
      }
      const x = Math.round(anchor.x * this.size.width);
      const y = Math.round(anchor.y * this.size.height);
      const left = anchor.x < this.spot().x;
      label.style.transform = `translate(${x}px, ${y}px) translate(${left ? '-100%' : '0'}, -50%)`;
      label.classList.toggle('left', left);
      label.style.opacity = anchor.behind ? '0.3' : '1';
      label.classList.toggle('near', !anchor.behind);
    }
  }
}

/** One golem that cannot be drawn does not keep the next ones waiting. */
function sketchOf(scene: GolemScene, look: MascotAppearance): string | null {
  try {
    return scene.sketch(look);
  } catch {
    return null;
  }
}

/** Syllables, for a voice nobody can measure. */
function murmur(now: number): number {
  const time = now / 1000;
  const syllable = Math.max(0, Math.sin(time * 17) * 0.6 + Math.sin(time * 11.3 + 1) * 0.5);
  const phrase = 0.55 + 0.45 * Math.sin(time * 1.7);
  return Math.min(1, syllable * phrase + 0.08);
}
