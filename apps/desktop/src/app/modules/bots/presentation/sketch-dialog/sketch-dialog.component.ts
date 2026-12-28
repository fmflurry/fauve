import { translate } from '@/core/i18n';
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
  untracked,
  viewChild,
} from '@angular/core';
import {
  sketchImageMaxLength,
  sketchNoteMaxLength,
  sketchPointsMax,
  sketchShapesMax,
  sketchStrokePointsMax,
  sketchTag,
  sketchTextMaxLength,
  sketchTitleMaxLength,
  type BoardSummary,
  type Bot,
  type CreateSketchRequest,
  type Sketch,
  type SketchMode,
} from '@fauve/shared';
import { copyText } from '@/context-menu/clipboard';
import { closeOnBack } from '@/core/screen-history';
import {
  boardBounds,
  boardFromInk,
  draggedEnough,
  emptyBoard,
  eraseAt,
  exportCamera,
  exportFrame,
  fitCamera,
  homeCamera,
  isBlank,
  isShapeTool,
  itemAt,
  itemBounds,
  maxZoom,
  minZoom,
  moveItem,
  panBy,
  pointCount,
  record,
  redo,
  removeItem,
  shapeFrom,
  startHistory,
  strokeWidths,
  textSize,
  toScreen,
  toWorld,
  undo,
  zoomAt,
  zoomBy,
  zoomStep,
  type BoardDoc,
  type BoardItem,
  type BoardTool,
  type Camera,
  type DragShape,
  type DragShapeKind,
  type History,
  type Spot,
  type TextShape,
} from '@/modules/bots/core/rules/sketch-board';
import { storedInk, type PageSize } from '@/modules/bots/core/rules/sketch-ink';
import { defaultSketchTitle, type SketchView } from '@/modules/bots/core/rules/sketch-view';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { MermaidDiagram } from '@/modules/bots/presentation/mermaid/mermaid-diagram.component';
import { paintScene, type LiveStroke } from './sketch-paint';

export type SketchSend = {
  readonly golemId: string;
  readonly mode: SketchMode;
  readonly note: string;
};

export type SketchCardChoice = { readonly id: string; readonly title: string };

type Point = [x: number, y: number, width: number];

const inks = [
  {
    get name() {
      return translate('Ink');
    },
    colour: '#1f2937',
  },
  {
    get name() {
      return translate('Blue');
    },
    colour: '#1d4ed8',
  },
  {
    get name() {
      return translate('Red');
    },
    colour: '#b91c1c',
  },
  {
    get name() {
      return translate('Green');
    },
    colour: '#15803d',
  },
  {
    get name() {
      return translate('Orange');
    },
    colour: '#c2410c',
  },
  {
    get name() {
      return translate('Purple');
    },
    colour: '#7e22ce',
  },
] as const;

const tools: readonly { readonly id: BoardTool; readonly name: string; readonly key: string }[] = [
  {
    id: 'select',
    get name() {
      return translate('Select and move');
    },
    key: 'v',
  },
  {
    id: 'hand',
    get name() {
      return translate('Hand');
    },
    key: 'h',
  },
  {
    id: 'pen',
    get name() {
      return translate('Pen');
    },
    key: 'p',
  },
  {
    id: 'eraser',
    get name() {
      return translate('Eraser');
    },
    key: 'e',
  },
  {
    id: 'rect',
    get name() {
      return translate('Rectangle');
    },
    key: 'r',
  },
  {
    id: 'ellipse',
    get name() {
      return translate('Ellipse');
    },
    key: 'o',
  },
  {
    id: 'line',
    get name() {
      return translate('Line');
    },
    key: 'l',
  },
  {
    id: 'arrow',
    get name() {
      return translate('Arrow');
    },
    key: 'a',
  },
  {
    id: 'text',
    get name() {
      return translate('Text');
    },
    key: 't',
  },
];

const copyNoteMs = 1500;
const pictureDensity = 2;
const reachPx = 8;
const wheelZoomRate = 0.0025;

type Gesture =
  | { readonly kind: 'pan'; readonly pointerId: number; last: Spot }
  | {
      readonly kind: 'pinch';
      readonly ids: readonly [number, number];
      readonly camera: Camera;
      readonly mid: Spot;
      readonly distance: number;
    }
  | {
      readonly kind: 'ink';
      readonly pointerId: number;
      readonly stroke: LiveStroke & { points: Point[] };
    }
  | {
      readonly kind: 'shape';
      readonly pointerId: number;
      readonly shapeKind: DragShapeKind;
      readonly from: Spot;
      shape: DragShape | null;
    }
  | { readonly kind: 'erase'; readonly pointerId: number; doc: BoardDoc }
  | {
      readonly kind: 'move';
      readonly pointerId: number;
      readonly item: BoardItem;
      readonly from: Spot;
      readonly start: BoardDoc;
      doc: BoardDoc;
    };

type TextEdit = {
  readonly at: Spot;
  readonly index: number | null;
  readonly colour: string;
  readonly size: number;
  readonly value: string;
};

@Component({
  selector: 'fauve-sketch-dialog',
  imports: [ConfirmDialog, MermaidDiagram],
  templateUrl: './sketch-dialog.component.html',
  styleUrls: [
    './sketch-dialog.component.css',
    './sketch-dialog.canvas.css',
    './sketch-dialog.actions.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'dismiss()',
    '(document:keydown)': 'onKey($event)',
    '(document:keyup)': 'onKeyUp($event)',
    '(window:blur)': 'spaceHeld.set(false)',
  },
})
export class SketchDialog {
  protected readonly tr = translate;

  readonly sketch = input.required<Sketch | null>();
  readonly startView = input<SketchView>('sketch');
  readonly backdropUrl = input<string | null>(null);
  readonly boards = input.required<readonly BoardSummary[]>();
  readonly cards = input<readonly SketchCardChoice[]>([]);
  readonly golems = input.required<readonly Bot[]>();
  readonly startBoardId = input<string | null>(null);
  readonly startCardId = input<string | null>(null);
  readonly busy = input(false);
  readonly problem = input<string | null>(null);
  readonly starting = input(false);
  readonly savedStamp = input(0);
  readonly closed = output<void>();
  readonly mermaid = output<CreateSketchRequest>();
  readonly saved = output<CreateSketchRequest>();
  readonly sent = output<{ draft: CreateSketchRequest; send: SketchSend }>();
  readonly removed = output<void>();
  readonly boardPicked = output<string | null>();

  protected readonly inks = inks;
  protected readonly tools = tools;
  protected readonly widths = strokeWidths;
  protected readonly titleMaxLength = sketchTitleMaxLength;
  protected readonly noteMaxLength = sketchNoteMaxLength;
  protected readonly textMaxLength = sketchTextMaxLength;
  protected readonly paper = viewChild.required<ElementRef<HTMLElement>>('paper');
  protected readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly textBox = viewChild<ElementRef<HTMLTextAreaElement>>('textBox');

  protected readonly title = signal('');
  protected readonly boardId = signal<string | null>(null);
  protected readonly cardId = signal<string | null>(null);
  protected readonly mode = signal<SketchMode>('diagram');
  protected readonly view = signal<SketchView>('sketch');
  protected readonly tool = signal<BoardTool>('pen');
  protected readonly ink = signal<string>(inks[0].colour);
  protected readonly width = signal<number>(strokeWidths[1]);
  protected readonly pencilOnly = signal(false);
  private readonly history = signal<History<BoardDoc>>(startHistory(emptyBoard));
  protected readonly camera = signal<Camera>(homeCamera);
  protected readonly selected = signal<BoardItem | null>(null);
  protected readonly editing = signal<TextEdit | null>(null);
  protected readonly spaceHeld = signal(false);
  protected readonly inking = signal(false);
  protected readonly panning = signal(false);
  protected readonly note = signal('');
  protected readonly golemId = signal('');
  protected readonly sending = signal(false);
  protected readonly confirming = signal<'delete' | 'discard' | null>(null);
  protected readonly copied = signal(false);
  protected readonly diagramNote = signal<string | null>(null);
  protected readonly dirty = signal(false);
  protected readonly full = signal(false);
  private readonly base = signal<HTMLImageElement | null>(null);

  protected readonly doc = computed(() => this.history().present);
  protected readonly empty = computed(() => isBlank(this.doc()));
  protected readonly canUndo = computed(() => this.history().past.length > 0);
  protected readonly canRedo = computed(() => this.history().future.length > 0);
  protected readonly zoomPercent = computed(() => Math.round(this.camera().zoom * 100));
  protected readonly atMinZoom = computed(() => this.camera().zoom <= minZoom);
  protected readonly atMaxZoom = computed(() => this.camera().zoom >= maxZoom);
  protected readonly diagram = computed(() => this.sketch()?.diagram ?? '');
  protected readonly hasDiagram = computed(() => this.diagram().length > 0);
  protected readonly generating = computed(
    () => this.starting() || this.sketch()?.diagramStatus === 'pending',
  );
  protected readonly diagramFailed = computed(
    () => !this.generating() && this.sketch()?.diagramStatus === 'failed',
  );
  protected readonly diagramError = computed(
    () => this.sketch()?.diagramError ?? translate('The diagram could not be drawn'),
  );
  protected readonly hasDiagramFace = computed(
    () => this.hasDiagram() || this.generating() || this.diagramFailed(),
  );
  protected readonly diagramGolem = computed(() => {
    const sketch = this.sketch();
    const id = sketch?.golemId ?? null;
    if (id === null) {
      return sketch?.diagramStatus === 'done' ? 'Fauve' : translate('a deleted agent');
    }
    return this.golems().find((golem) => golem.id === id)?.name ?? translate('a deleted agent');
  });
  protected readonly blank = computed(() => this.empty() && this.backdropUrl() === null);
  protected readonly ready = computed(
    () =>
      !this.blank() &&
      this.title().trim().length > 0 &&
      !this.busy() &&
      (this.backdropUrl() === null || this.base() !== null),
  );
  protected readonly sendable = computed(
    () =>
      this.ready() &&
      this.golemId().length > 0 &&
      (this.mode() === 'diagram' || this.boardId() !== null),
  );
  protected readonly tag = computed(() => {
    const sketch = this.sketch();
    return sketch === null ? null : sketchTag(sketch.title);
  });
  protected readonly editBox = computed(() => {
    const edit = this.editing();
    if (edit === null) {
      return null;
    }
    const camera = this.camera();
    const at = toScreen(camera, edit.at);
    return { left: at.x, top: at.y, fontSize: edit.size * camera.zoom, colour: edit.colour };
  });
  protected readonly cursor = computed(() => {
    if (this.panning()) {
      return 'grabbing';
    }
    if (this.spaceHeld() || this.tool() === 'hand') {
      return 'grab';
    }
    switch (this.tool()) {
      case 'select':
        return 'default';
      case 'text':
        return 'text';
      case 'eraser':
        return 'cell';
      default:
        return 'crosshair';
    }
  });

  private page: PageSize = { width: 0, height: 0 };
  private gesture: Gesture | null = null;
  private readonly pointers = new Map<number, Spot>();
  private penSeen = false;
  private fitPending = true;
  private gestureZoom: { readonly camera: Camera; readonly at: Spot } | null = null;
  private frame: number | null = null;
  private openedId: string | null | undefined;
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly resize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.size());

  constructor() {
    closeOnBack(() => {
      const leaving = !this.busy() && !this.dirty();
      this.close();
      return leaving;
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.noteTimer);
      this.resize?.disconnect();
      if (this.frame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.frame);
      }
    });
    effect(() => {
      const sketch = this.sketch();
      untracked(() => this.open(sketch));
    });
    effect(() => {
      if (this.view() === 'diagram' && !this.hasDiagramFace()) {
        untracked(() => this.view.set('sketch'));
      }
    });
    effect(() => {
      if (this.savedStamp() > 0) {
        untracked(() => this.dirty.set(false));
      }
    });
    effect(() => {
      const golems = this.golems();
      if (this.golemId().length === 0 && golems[0] !== undefined) {
        this.golemId.set(golems[0].id);
      }
    });
    effect((onCleanup) => {
      const url = this.backdropUrl();
      if (url === null) {
        this.base.set(null);
        return;
      }
      const image = new Image();
      image.onload = () => this.base.set(image);
      image.src = url;
      onCleanup(() => {
        image.onload = null;
      });
    });
    effect(() => {
      const wanted = this.startView();
      untracked(() => this.pickView(wanted));
    });
    afterNextRender(() => {
      this.size();
      this.resize?.observe(this.paper().nativeElement);
    });
    effect(() => {
      this.doc();
      this.camera();
      this.selected();
      const base = this.base();
      untracked(() => {
        if (base !== null && this.page.width === 0) {
          this.page = {
            width: Math.round(base.naturalWidth / pictureDensity),
            height: Math.round(base.naturalHeight / pictureDensity),
          };
          this.fitPending = true;
          this.size();
        }
        this.schedule();
      });
    });
    effect(() => {
      if (this.editing() !== null) {
        queueMicrotask(() => this.textBox()?.nativeElement.focus());
      }
    });
  }

  private open(sketch: Sketch | null): void {
    const id = sketch?.id ?? null;
    if (id === this.openedId) {
      return;
    }
    if (this.openedId === null && sketch !== null) {
      this.openedId = id;
      this.title.set(sketch.title);
      this.boardId.set(sketch.boardId);
      this.cardId.set(sketch.cardId);
      return;
    }
    this.openedId = id;
    this.title.set(sketch?.title ?? defaultSketchTitle(new Date()));
    this.boardId.set(sketch === null ? this.startBoardId() : sketch.boardId);
    this.cardId.set(sketch === null ? this.startCardId() : sketch.cardId);
    this.mode.set(sketch?.mode ?? (this.boardId() === null ? 'diagram' : 'cards'));
    const diagramFace =
      (sketch?.diagram.length ?? 0) > 0 ||
      sketch?.diagramStatus === 'pending' ||
      sketch?.diagramStatus === 'failed';
    this.view.set(this.startView() === 'diagram' && diagramFace ? 'diagram' : 'sketch');
    this.diagramNote.set(null);
    this.page = { width: sketch?.ink.width ?? 0, height: sketch?.ink.height ?? 0 };
    this.history.set(startHistory(boardFromInk(sketch?.ink)));
    this.selected.set(null);
    this.editing.set(null);
    this.gesture = null;
    this.fitPending = true;
    this.full.set(false);
    this.dirty.set(false);
    this.boardPicked.emit(this.boardId());
  }

  protected onTitle(event: Event): void {
    this.title.set(inputValue(event));
    this.dirty.set(true);
  }

  protected onBoard(event: Event): void {
    const picked = inputValue(event);
    this.boardId.set(picked.length === 0 ? null : picked);
    this.cardId.set(null);
    if (this.boardId() === null) {
      this.mode.set('diagram');
    }
    this.dirty.set(true);
    this.boardPicked.emit(this.boardId());
  }

  protected onCard(event: Event): void {
    const picked = inputValue(event);
    this.cardId.set(picked.length === 0 ? null : picked);
    this.dirty.set(true);
  }

  protected onNote(event: Event): void {
    this.note.set(inputValue(event));
  }

  protected onGolem(event: Event): void {
    this.golemId.set(inputValue(event));
  }

  protected pickMode(mode: SketchMode): void {
    this.mode.set(mode);
  }

  protected pickView(view: SketchView): void {
    if (view === 'diagram' && !this.hasDiagramFace()) {
      return;
    }
    this.view.set(view);
  }

  protected async copyDiagram(): Promise<void> {
    const source = this.diagram();
    if (source.length === 0) {
      return;
    }
    let copied = true;
    try {
      await copyText(source);
    } catch {
      copied = false;
    }
    this.diagramNote.set(copied ? translate('Copied') : translate('Copy failed'));
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.diagramNote.set(null), copyNoteMs);
  }

  protected pickTool(tool: BoardTool): void {
    this.commitText();
    this.tool.set(tool);
    if (tool !== 'select') {
      this.selected.set(null);
    }
  }

  protected pickInk(colour: string): void {
    this.ink.set(colour);
    if (this.tool() === 'eraser' || this.tool() === 'hand' || this.tool() === 'select') {
      this.tool.set('pen');
      this.selected.set(null);
    }
  }

  protected pickWidth(width: number): void {
    this.width.set(width);
  }

  protected togglePenOnly(): void {
    this.pencilOnly.update((on) => !on);
  }

  protected toggleSending(): void {
    this.sending.update((open) => !open);
  }

  protected toMermaid(): void {
    if (this.empty() || this.generating()) {
      return;
    }
    this.commitText();
    const draft = this.ready() ? this.draft() : null;
    if (draft === null) {
      return;
    }
    this.mermaid.emit(draft);
    this.view.set('diagram');
  }

  private change(next: BoardDoc): void {
    if (next === this.doc()) {
      return;
    }
    this.history.update((history) => record(history, next));
    this.full.set(false);
    this.dirty.set(true);
  }

  protected undo(): void {
    this.commitText();
    if (!this.canUndo()) {
      return;
    }
    this.history.update(undo);
    this.selected.set(null);
    this.full.set(false);
    this.dirty.set(true);
  }

  protected redo(): void {
    if (!this.canRedo()) {
      return;
    }
    this.history.update(redo);
    this.selected.set(null);
    this.dirty.set(true);
  }

  protected clear(): void {
    this.editing.set(null);
    this.selected.set(null);
    this.change(emptyBoard);
  }

  protected deleteSelected(): void {
    const item = this.selected();
    if (item === null) {
      return;
    }
    this.selected.set(null);
    this.change(removeItem(this.doc(), item));
  }

  private viewport(): { readonly width: number; readonly height: number } {
    const element = this.canvas().nativeElement;
    return { width: element.clientWidth, height: element.clientHeight };
  }

  private centre(): Spot {
    const viewport = this.viewport();
    return { x: viewport.width / 2, y: viewport.height / 2 };
  }

  protected zoomIn(): void {
    this.camera.update((camera) => zoomBy(camera, zoomStep, this.centre()));
  }

  protected zoomOut(): void {
    this.camera.update((camera) => zoomBy(camera, 1 / zoomStep, this.centre()));
  }

  protected actualSize(): void {
    this.camera.update((camera) => zoomAt(camera, 1, this.centre()));
  }

  protected fitAll(): void {
    this.camera.set(fitCamera(boardBounds(this.doc(), this.backdropPage()), this.viewport()));
  }

  protected onWheel(event: WheelEvent): void {
    if (this.view() !== 'sketch') {
      return;
    }
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.viewport().height : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    if (event.ctrlKey || event.metaKey) {
      const at = this.local(event);
      this.camera.update((camera) => zoomBy(camera, Math.exp(-dy * wheelZoomRate), at));
      return;
    }
    const sideways = event.shiftKey && dx === 0;
    this.camera.update((camera) => panBy(camera, sideways ? -dy : -dx, sideways ? 0 : -dy));
  }

  protected onGestureStart(event: Event): void {
    event.preventDefault();
    const at = this.local(event as unknown as MouseEvent);
    this.gestureZoom = { camera: this.camera(), at };
  }

  protected onGestureChange(event: Event): void {
    event.preventDefault();
    const start = this.gestureZoom;
    const scale = (event as Event & { scale?: number }).scale ?? 1;
    if (start !== null) {
      this.camera.set(zoomAt(start.camera, start.camera.zoom * scale, start.at));
    }
  }

  protected onGestureEnd(event: Event): void {
    event.preventDefault();
    this.gestureZoom = null;
  }

  protected onKey(event: KeyboardEvent): void {
    if (this.confirming() !== null || this.view() !== 'sketch' || typing(event.target)) {
      return;
    }
    const command = event.ctrlKey || event.metaKey;
    if (this.editing() !== null && !command && !event.altKey) {
      this.typeIntoEdit(event);
      return;
    }
    const key = event.key.toLowerCase();
    if (key === ' ') {
      if (event.target instanceof HTMLButtonElement) {
        return;
      }
      event.preventDefault();
      this.spaceHeld.set(true);
      return;
    }
    if (command && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        this.redo();
      } else {
        this.undo();
      }
      return;
    }
    if (command && key === 'y') {
      event.preventDefault();
      this.redo();
      return;
    }
    if (command || event.altKey) {
      return;
    }
    if (key === 'delete' || key === 'backspace') {
      if (this.selected() !== null) {
        event.preventDefault();
        this.deleteSelected();
      }
      return;
    }
    if (key === '+' || key === '=') {
      this.zoomIn();
    } else if (key === '-' || key === '_') {
      this.zoomOut();
    } else if (key === '0') {
      this.actualSize();
    } else if (key === '1') {
      this.fitAll();
    } else {
      const tool = tools.find((entry) => entry.key === key);
      if (tool !== undefined) {
        this.pickTool(tool.id);
      }
    }
  }

  protected onKeyUp(event: KeyboardEvent): void {
    if (event.key === ' ') {
      this.spaceHeld.set(false);
    }
  }

  private typeIntoEdit(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.commitText();
      return;
    }
    const typed = event.key === 'Enter' ? '\n' : event.key.length === 1 ? event.key : null;
    if (typed === null) {
      return;
    }
    event.preventDefault();
    this.editing.update((edit) =>
      edit === null ? null : { ...edit, value: (edit.value + typed).slice(0, sketchTextMaxLength) },
    );
  }

  protected onTextInput(event: Event): void {
    const value = inputValue(event);
    this.editing.update((edit) => (edit === null ? null : { ...edit, value }));
  }

  protected onTextKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      this.editing.set(null);
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.commitText();
    }
  }

  protected commitText(): void {
    const edit = this.editing();
    if (edit === null) {
      return;
    }
    this.editing.set(null);
    const text = edit.value.replace(/\s+$/u, '').slice(0, sketchTextMaxLength);
    const doc = this.doc();
    const shape: TextShape = {
      kind: 'text',
      colour: edit.colour,
      size: edit.size,
      from: [edit.at.x, edit.at.y],
      text,
    };
    if (edit.index === null) {
      if (text.trim().length > 0 && this.roomForShape()) {
        this.change({ ...doc, shapes: [...doc.shapes, shape] });
      }
      return;
    }
    const index = edit.index;
    this.change(
      text.trim().length === 0
        ? { ...doc, shapes: doc.shapes.filter((_, at) => at !== index) }
        : { ...doc, shapes: doc.shapes.map((old, at) => (at === index ? shape : old)) },
    );
  }

  private startText(at: Spot): void {
    this.commitText();
    const doc = this.doc();
    const hit = itemAt(doc, at, reachPx / this.camera().zoom);
    const shape = hit?.type === 'shape' ? doc.shapes[hit.index] : undefined;
    if (hit !== null && shape?.kind === 'text') {
      this.editing.set({
        at: { x: shape.from[0], y: shape.from[1] },
        index: hit.index,
        colour: shape.colour,
        size: shape.size,
        value: shape.text,
      });
      return;
    }
    this.editing.set({
      at,
      index: null,
      colour: this.ink(),
      size: textSize(this.width()),
      value: '',
    });
  }

  private roomForShape(): boolean {
    const room = this.doc().shapes.length < sketchShapesMax;
    this.full.set(!room);
    return room;
  }

  protected copyTag(): void {
    const tag = this.tag();
    if (tag === null) {
      return;
    }
    void copyText(tag).then(
      () => this.copied.set(true),
      () => this.copied.set(false),
    );
  }

  protected dismiss(): void {
    if (this.confirming() !== null) {
      return;
    }
    if (!this.busy() && !this.dirty()) {
      this.closed.emit();
    }
  }

  protected close(): void {
    if (this.busy()) {
      return;
    }
    if (this.dirty()) {
      this.confirming.set('discard');
    } else {
      this.closed.emit();
    }
  }

  protected askDelete(): void {
    this.confirming.set('delete');
  }

  protected cancelConfirm(): void {
    this.confirming.set(null);
  }

  protected confirm(): void {
    const asked = this.confirming();
    this.confirming.set(null);
    if (asked === 'delete') {
      this.removed.emit();
    } else if (asked === 'discard') {
      this.closed.emit();
    }
  }

  protected save(): void {
    this.commitText();
    const draft = this.ready() ? this.draft() : null;
    if (draft !== null) {
      this.saved.emit(draft);
    }
  }

  protected saveAndSend(): void {
    this.commitText();
    const draft = this.sendable() ? this.draft() : null;
    if (draft !== null) {
      this.sent.emit({
        draft,
        send: { golemId: this.golemId(), mode: this.mode(), note: this.note().trim() },
      });
    }
  }

  private draft(): CreateSketchRequest | null {
    const frame = exportFrame(boardBounds(this.doc(), this.backdropPage()));
    if (frame === null) {
      return null;
    }
    const sheet = document.createElement('canvas');
    sheet.width = frame.width;
    sheet.height = frame.height;
    const context = sheet.getContext('2d');
    if (context === null) {
      return null;
    }
    paintScene(context, {
      doc: this.doc(),
      camera: exportCamera(frame),
      viewport: { width: frame.width / frame.scale, height: frame.height / frame.scale },
      density: 1,
      grid: false,
      backdrop: this.backdrop(),
      live: null,
      preview: null,
      selection: null,
    });
    const imagePng = sheet.toDataURL('image/png').split(',')[1] ?? '';
    if (imagePng.length === 0 || imagePng.length > sketchImageMaxLength) {
      return null;
    }
    return {
      title: this.title().trim(),
      boardId: this.boardId(),
      cardId: this.cardId(),
      ink: storedInk(this.page, this.doc()),
      imagePng,
    };
  }

  private backdropPage(): PageSize | null {
    return this.base() === null ? null : this.page;
  }

  private backdrop(): { image: HTMLImageElement; page: PageSize } | null {
    const image = this.base();
    return image === null || this.page.width === 0 ? null : { image, page: this.page };
  }

  private size(): void {
    const element = this.canvas().nativeElement;
    const box = element.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 3);
    const width = Math.max(Math.round(box.width * density), 1);
    const height = Math.max(Math.round(box.height * density), 1);
    if (this.fitPending && box.width > 0 && box.height > 0) {
      this.fitPending = false;
      const bounds = boardBounds(this.doc(), this.backdropPage() ?? this.page);
      this.camera.set(
        bounds === null
          ? homeCamera
          : fitCamera(bounds, { width: element.clientWidth, height: element.clientHeight }),
      );
    }
    if (element.width === width && element.height === height) {
      return;
    }
    element.width = width;
    element.height = height;
    this.draw();
  }

  private density(): number {
    return this.canvas().nativeElement.width / Math.max(this.canvas().nativeElement.clientWidth, 1);
  }

  private schedule(): void {
    if (typeof requestAnimationFrame !== 'function') {
      this.draw();
      return;
    }
    if (this.frame !== null) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.draw();
    });
  }

  private draw(): void {
    const context = this.canvas().nativeElement.getContext('2d');
    if (context === null) {
      return;
    }
    const gesture = this.gesture;
    const doc = gesture?.kind === 'erase' || gesture?.kind === 'move' ? gesture.doc : this.doc();
    const item = this.selected();
    paintScene(context, {
      doc,
      camera: this.camera(),
      viewport: this.viewport(),
      density: this.density(),
      grid: true,
      backdrop: this.backdrop(),
      live: gesture?.kind === 'ink' ? gesture.stroke : null,
      preview: gesture?.kind === 'shape' ? gesture.shape : null,
      selection: item === null ? null : itemBounds(doc, item),
    });
  }

  private local(event: { clientX: number; clientY: number }): Spot {
    const box = this.canvas().nativeElement.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private world(event: { clientX: number; clientY: number }): Spot {
    return toWorld(this.camera(), this.local(event));
  }

  private point(event: PointerEvent): Point {
    const spot = this.world(event);
    const width = this.width();
    const pressed =
      event.pointerType === 'pen' ? width * (0.4 + 1.2 * clamp01(event.pressure)) : width;
    return [spot.x, spot.y, Math.min(Math.max(pressed, 0.1), 40)];
  }

  protected onDown(event: PointerEvent): void {
    if (this.busy() || this.view() !== 'sketch') {
      return;
    }
    this.pointers.set(event.pointerId, this.local(event));
    if (event.pointerType === 'pen') {
      this.penSeen = true;
    }
    if (event.pointerType === 'touch' && this.pointers.size === 2) {
      this.startPinch();
      return;
    }
    if (this.pointers.size > 1 || this.gesture !== null) {
      return;
    }
    event.preventDefault();
    if (document.activeElement instanceof HTMLButtonElement) {
      document.activeElement.blur();
    }
    this.capture(event.pointerId);
    const tool = this.tool();
    const fingerPans =
      event.pointerType === 'touch' && (this.pencilOnly() || this.penSeen) && tool !== 'select';
    if (event.button === 1 || tool === 'hand' || this.spaceHeld() || fingerPans) {
      this.startPan(event.pointerId, this.local(event));
      return;
    }
    const at = this.world(event);
    const reach = reachPx / this.camera().zoom;
    if (tool === 'text') {
      this.startText(at);
      return;
    }
    this.commitText();
    if (tool === 'select') {
      const item = itemAt(this.doc(), at, reach);
      this.selected.set(item);
      if (item === null) {
        this.startPan(event.pointerId, this.local(event));
        return;
      }
      this.gesture = {
        kind: 'move',
        pointerId: event.pointerId,
        item,
        from: at,
        start: this.doc(),
        doc: this.doc(),
      };
      this.inking.set(true);
      return;
    }
    if (tool === 'eraser') {
      this.gesture = {
        kind: 'erase',
        pointerId: event.pointerId,
        doc: eraseAt(this.doc(), at, reach),
      };
      this.inking.set(true);
      this.schedule();
      return;
    }
    if (isShapeTool(tool)) {
      if (!this.roomForShape()) {
        return;
      }
      this.gesture = {
        kind: 'shape',
        pointerId: event.pointerId,
        shapeKind: tool,
        from: at,
        shape: null,
      };
      this.inking.set(true);
      return;
    }
    if (pointCount(this.doc()) >= sketchPointsMax) {
      this.full.set(true);
      return;
    }
    this.gesture = {
      kind: 'ink',
      pointerId: event.pointerId,
      stroke: { colour: this.ink(), erase: false, points: [this.point(event)] },
    };
    this.inking.set(true);
    this.schedule();
  }

  private capture(pointerId: number): void {
    try {
      this.canvas().nativeElement.setPointerCapture(pointerId);
    } catch {
      // A pointer the browser already let go of cannot be captured; its moves still arrive.
    }
  }

  private startPan(pointerId: number, at: Spot): void {
    this.gesture = { kind: 'pan', pointerId, last: at };
    this.panning.set(true);
  }

  private startPinch(): void {
    const [first, second] = [...this.pointers.entries()];
    if (first === undefined || second === undefined) {
      return;
    }
    this.gesture = {
      kind: 'pinch',
      ids: [first[0], second[0]],
      camera: this.camera(),
      mid: midpoint(first[1], second[1]),
      distance: Math.max(distance(first[1], second[1]), 1),
    };
    this.inking.set(false);
    this.panning.set(true);
    this.schedule();
  }

  protected onMove(event: PointerEvent): void {
    if (!this.pointers.has(event.pointerId)) {
      return;
    }
    const here = this.local(event);
    this.pointers.set(event.pointerId, here);
    const gesture = this.gesture;
    if (gesture === null) {
      return;
    }
    event.preventDefault();
    switch (gesture.kind) {
      case 'pinch': {
        const first = this.pointers.get(gesture.ids[0]);
        const second = this.pointers.get(gesture.ids[1]);
        if (first === undefined || second === undefined) {
          return;
        }
        const mid = midpoint(first, second);
        const zoomed = zoomAt(
          gesture.camera,
          gesture.camera.zoom * (distance(first, second) / gesture.distance),
          gesture.mid,
        );
        this.camera.set(panBy(zoomed, mid.x - gesture.mid.x, mid.y - gesture.mid.y));
        return;
      }
      case 'pan': {
        if (gesture.pointerId !== event.pointerId) {
          return;
        }
        const dx = here.x - gesture.last.x;
        const dy = here.y - gesture.last.y;
        gesture.last = here;
        this.camera.update((camera) => panBy(camera, dx, dy));
        return;
      }
      case 'ink':
        this.inkTo(gesture.stroke, event);
        return;
      case 'shape': {
        const to = this.world(event);
        gesture.shape = draggedEnough(gesture.from, to, this.camera().zoom)
          ? shapeFrom(gesture.shapeKind, gesture.from, to, this.ink(), this.width(), event.shiftKey)
          : null;
        this.schedule();
        return;
      }
      case 'erase': {
        const reach = reachPx / this.camera().zoom;
        const events = event.getCoalescedEvents?.() ?? [];
        for (const part of events.length > 0 ? events : [event]) {
          gesture.doc = eraseAt(gesture.doc, this.world(part), reach);
        }
        this.schedule();
        return;
      }
      case 'move': {
        const to = this.world(event);
        gesture.doc = moveItem(
          gesture.start,
          gesture.item,
          to.x - gesture.from.x,
          to.y - gesture.from.y,
        );
        this.schedule();
        return;
      }
    }
  }

  private inkTo(stroke: LiveStroke & { points: Point[] }, event: PointerEvent): void {
    const total = pointCount(this.doc());
    const events = event.getCoalescedEvents?.() ?? [];
    for (const part of events.length > 0 ? events : [event]) {
      if (
        stroke.points.length >= sketchStrokePointsMax ||
        total + stroke.points.length >= sketchPointsMax
      ) {
        this.full.set(total + stroke.points.length >= sketchPointsMax);
        break;
      }
      stroke.points.push(this.point(part));
    }
    this.schedule();
  }

  protected onTouchMove(event: TouchEvent): void {
    if (event.cancelable) {
      event.preventDefault();
    }
  }

  protected onUp(event: PointerEvent): void {
    if (!this.pointers.delete(event.pointerId)) {
      return;
    }
    const gesture = this.gesture;
    if (gesture === null) {
      return;
    }
    if (gesture.kind === 'pinch') {
      if (this.pointers.size === 0) {
        this.endGesture();
      }
      return;
    }
    if (gesture.pointerId !== event.pointerId) {
      return;
    }
    event.preventDefault();
    this.endGesture();
    const doc = this.doc();
    switch (gesture.kind) {
      case 'ink':
        this.change({
          ...doc,
          strokes: [
            ...doc.strokes,
            { colour: gesture.stroke.colour, erase: false, points: gesture.stroke.points },
          ],
        });
        return;
      case 'shape':
        if (gesture.shape !== null) {
          this.change({ ...doc, shapes: [...doc.shapes, gesture.shape] });
        }
        return;
      case 'erase':
      case 'move':
        this.change(gesture.doc);
        return;
      case 'pan':
        return;
    }
  }

  private endGesture(): void {
    this.gesture = null;
    this.inking.set(false);
    this.panning.set(false);
    this.schedule();
  }
}

function clamp01(value: number): number {
  return Math.min(Math.max(Number.isFinite(value) ? value : 0.5, 0), 1);
}

function midpoint(left: Spot, right: Spot): Spot {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
}

function distance(left: Spot, right: Spot): number {
  return Math.hypot(right.x - left.x, right.y - left.y);
}

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}
