import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { BoardSummary, Bot, CreateSketchRequest, Sketch } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SketchDialog, type SketchSend } from './sketch-dialog.component';

const at = '2026-11-26T10:00:00.000Z';

const boards: BoardSummary[] = ['shop', 'blog'].map((id) => ({
  id,
  name: id === 'shop' ? 'Shop' : 'Blog',
  description: '',
  autoRun: false,
  defaultGolemId: null,
  scope: 'personal',
  color: null,
  manualGolemIds: [],
  golemIds: [],
  channelId: null,
  createdAt: at,
  updatedAt: at,
  counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
  blockedCount: 0,
}));

const golem = (id: string, name: string): Bot =>
  ({ id, name, description: '', appearance: {}, createdAt: at }) as unknown as Bot;

const stored: Sketch = {
  id: 's1',
  title: 'Checkout flow',
  boardId: 'shop',
  boardName: 'Shop',
  cardId: 'pay',
  cardTitle: 'Payment',
  screenshotId: 'shot-1',
  baseScreenshotId: null,
  mode: null,
  golemId: null,
  diagram: '',
  diagramStatus: null,
  diagramError: null,
  ink: {
    width: 640,
    height: 480,
    strokes: [{ colour: '#1f2937', erase: false, points: [[10, 10, 2]] }],
  },
  createdAt: at,
  updatedAt: at,
};

const redrawn: Sketch = {
  ...stored,
  mode: 'diagram',
  golemId: 'g1',
  diagram: 'flowchart LR\n  A --> B',
};

type Emitted = {
  closed: number;
  removed: number;
  saved: CreateSketchRequest[];
  sent: { draft: CreateSketchRequest; send: SketchSend }[];
  boardPicked: (string | null)[];
  mermaid: CreateSketchRequest[];
};

function fakeCanvas(): void {
  const context = new Proxy(
    { canvas: { width: 1280, height: 960 } },
    {
      get: (target, key) => (key in target ? target[key as 'canvas'] : () => undefined),
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
}

function render(
  sketch: Sketch | null,
  inputs: Record<string, unknown> = {},
): { fixture: ComponentFixture<SketchDialog>; host: HTMLElement; emitted: Emitted } {
  fakeCanvas();
  TestBed.configureTestingModule({ imports: [SketchDialog] });
  const fixture = TestBed.createComponent(SketchDialog);
  fixture.componentRef.setInput('sketch', sketch);
  fixture.componentRef.setInput('boards', boards);
  fixture.componentRef.setInput('cards', [{ id: 'pay', title: 'Payment' }]);
  fixture.componentRef.setInput('golems', [golem('g1', 'Builder'), golem('g2', 'Tester')]);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const emitted: Emitted = {
    closed: 0,
    removed: 0,
    saved: [],
    sent: [],
    boardPicked: [],
    mermaid: [],
  };
  const pad = fixture.componentInstance;
  pad.closed.subscribe(() => (emitted.closed += 1));
  pad.removed.subscribe(() => (emitted.removed += 1));
  pad.saved.subscribe((draft) => emitted.saved.push(draft));
  pad.sent.subscribe((request) => emitted.sent.push(request));
  pad.boardPicked.subscribe((boardId) => emitted.boardPicked.push(boardId));
  pad.mermaid.subscribe((draft) => emitted.mermaid.push(draft));
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const canvas = host.querySelector('canvas');
  if (canvas === null) {
    throw new Error('no pad');
  }
  Object.defineProperty(canvas, 'clientWidth', { value: 640 });
  Object.defineProperty(canvas, 'clientHeight', { value: 480 });
  canvas.width = 1280;
  canvas.height = 960;
  canvas.setPointerCapture = () => undefined;
  return { fixture, host, emitted };
}

function pen(host: HTMLElement, type: string, x: number, y: number): void {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
  Object.assign(event, { pointerId: 1, pointerType: 'mouse', pressure: 0.5 });
  host.querySelector('canvas')?.dispatchEvent(event);
}

function pointer(
  host: HTMLElement,
  type: string,
  x: number,
  y: number,
  pointerType: string,
  pointerId = 2,
): void {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
  Object.assign(event, { pointerId, pointerType, pressure: 0.5 });
  host.querySelector('canvas')?.dispatchEvent(event);
}

function saved(fixture: ComponentFixture<SketchDialog>, emitted: Emitted): unknown {
  fixture.detectChanges();
  button(fixture.nativeElement as HTMLElement, 'Save').click();
  return emitted.saved[0]?.ink.strokes.map((stroke) => stroke.points);
}

function canvas(host: HTMLElement): HTMLCanvasElement {
  return host.querySelector('canvas') as HTMLCanvasElement;
}

function draw(fixture: ComponentFixture<SketchDialog>): void {
  const host = fixture.nativeElement as HTMLElement;
  pen(host, 'pointerdown', 20, 30);
  pen(host, 'pointermove', 40, 60);
  pen(host, 'pointerup', 40, 60);
  fixture.detectChanges();
}

function button(host: ParentNode, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label || entry.getAttribute('aria-label') === label,
  );
  if (found === undefined) {
    throw new Error(`No button ${label}`);
  }
  return found;
}

function field(host: HTMLElement, label: string): HTMLInputElement | HTMLSelectElement {
  const found = [...host.querySelectorAll('label')].find((entry) =>
    entry.textContent?.trim().startsWith(label),
  );
  const control = found?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select');
  if (control === null || control === undefined) {
    throw new Error(`No field ${label}`);
  }
  return control;
}

function set(
  fixture: ComponentFixture<SketchDialog>,
  control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
): void {
  control.value = value;
  control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
  fixture.detectChanges();
}

describe('SketchDialog', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
    vi.useRealTimers();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('starts a new page with a title, on no board, and saves nothing while it is blank', () => {
    const { host, emitted } = render(null);

    expect(field(host, 'Title').value).toMatch(/^Sketch \d+ \w{3} \d\d:\d\d$/);
    expect(field(host, 'Board').value).toBe('');
    expect((field(host, 'Card') as HTMLSelectElement).disabled).toBe(true);
    expect(button(host, 'Save').disabled).toBe(true);
    expect(() => button(host, 'Delete')).toThrow();
    expect(host.textContent).not.toContain('Tag it in a chat');
    expect(emitted.boardPicked).toEqual([null]);
  });

  it('starts a new page on the board and the card it was opened from', () => {
    const { host, emitted } = render(null, { startBoardId: 'shop', startCardId: 'pay' });

    expect(field(host, 'Board').value).toBe('shop');
    expect(field(host, 'Card').value).toBe('pay');
    expect(emitted.boardPicked).toEqual(['shop']);
  });

  it('saves a board once it has ink, in world units, with no page of its own', () => {
    const { fixture, host, emitted } = render(null);
    set(fixture, field(host, 'Title'), '  Checkout flow ');
    draw(fixture);

    button(host, 'Save').click();

    expect(emitted.saved).toEqual([
      {
        title: 'Checkout flow',
        boardId: null,
        cardId: null,
        imagePng: 'AAAA',
        ink: {
          width: 0,
          height: 0,
          strokes: [
            {
              colour: '#1f2937',
              erase: false,
              points: [
                [20, 30, 4],
                [40, 60, 4],
              ],
            },
          ],
          shapes: [],
        },
      },
    ]);
  });

  it('crops the picture a golem reads to what is drawn, wherever it is on the board', () => {
    const sizes: { width: number; height: number }[] = [];
    const { fixture, host, emitted } = render(null);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      sizes.push({ width: this.width, height: this.height });
      return 'data:image/png;base64,AAAA';
    });
    button(host, 'Rectangle').click();
    pen(host, 'pointerdown', 100, 100);
    pen(host, 'pointermove', 200, 150);
    pen(host, 'pointerup', 200, 150);
    fixture.detectChanges();

    button(host, 'Save').click();

    expect(sizes).toEqual([{ width: (100 + 4 + 48) * 2, height: (50 + 4 + 48) * 2 }]);
    expect(emitted.saved[0]?.ink.shapes).toEqual([
      { kind: 'rect', colour: '#1f2937', width: 4, from: [100, 100], to: [200, 150] },
    ]);
  });

  it('inks at once with a finger, and a second finger pinches instead, keeping no stroke', () => {
    const { fixture, host, emitted } = render(null);

    pointer(host, 'pointerdown', 20, 30, 'touch', 2);
    pointer(host, 'pointermove', 40, 60, 'touch', 2);
    pointer(host, 'pointerup', 40, 60, 'touch', 2);
    fixture.detectChanges();
    expect(host.querySelector('.hint')).toBeNull();

    pointer(host, 'pointerdown', 100, 100, 'touch', 3);
    pointer(host, 'pointermove', 110, 100, 'touch', 3);
    pointer(host, 'pointerdown', 200, 100, 'touch', 4);
    pointer(host, 'pointermove', 50, 100, 'touch', 3);
    pointer(host, 'pointermove', 250, 100, 'touch', 4);
    pointer(host, 'pointerup', 50, 100, 'touch', 3);
    pointer(host, 'pointerup', 250, 100, 'touch', 4);
    fixture.detectChanges();

    expect(host.querySelector('.zoom .level')?.textContent?.trim()).toBe('222%');
    expect(saved(fixture, emitted)).toEqual([
      [
        [20, 30, 4],
        [40, 60, 4],
      ],
    ]);
  });

  it('pans with a finger once a pen was seen, and the pen keeps drawing', () => {
    const { fixture, host, emitted } = render(null);

    pointer(host, 'pointerdown', 50, 60, 'pen', 5);
    pointer(host, 'pointerup', 50, 60, 'pen', 5);
    pointer(host, 'pointerdown', 300, 300, 'touch', 6);
    pointer(host, 'pointermove', 200, 250, 'touch', 6);
    pointer(host, 'pointerup', 200, 250, 'touch', 6);
    pointer(host, 'pointerdown', 50, 60, 'pen', 7);
    pointer(host, 'pointerup', 50, 60, 'pen', 7);

    const points = saved(fixture, emitted) as [number, number, number][][];
    expect(points.map((stroke) => stroke[0]?.slice(0, 2))).toEqual([
      [50, 60],
      [150, 110],
    ]);
  });

  it('pans with the wheel and the hand, and zooms with ctrl and the zoom buttons', () => {
    const { fixture, host, emitted } = render(null);
    const canvas = host.querySelector('canvas') as HTMLCanvasElement;
    const level = (): string | undefined => host.querySelector('.zoom .level')?.textContent?.trim();

    canvas.dispatchEvent(new WheelEvent('wheel', { deltaX: 30, deltaY: 40, cancelable: true }));
    button(host, 'Hand').click();
    pen(host, 'pointerdown', 100, 100);
    pen(host, 'pointermove', 90, 80);
    pen(host, 'pointerup', 90, 80);
    fixture.detectChanges();
    expect(level()).toBe('100%');

    button(host, 'Pen').click();
    pen(host, 'pointerdown', 0, 0);
    pen(host, 'pointerup', 0, 0);
    fixture.detectChanges();
    expect(saved(fixture, emitted)).toEqual([[[40, 60, 4]]]);

    button(host, 'Zoom in').click();
    fixture.detectChanges();
    expect(level()).toBe('125%');
    button(host, 'Zoom out').click();
    button(host, 'Zoom out').click();
    fixture.detectChanges();
    expect(level()).toBe('80%');
    canvas.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -100,
        ctrlKey: true,
        clientX: 0,
        clientY: 0,
        cancelable: true,
      }),
    );
    fixture.detectChanges();
    expect(level()).toBe('103%');
    button(host, 'Zoom to 100%').click();
    fixture.detectChanges();
    expect(level()).toBe('100%');
  });

  it('keeps the zoom between 10% and 800%', () => {
    const { fixture, host } = render(null);
    for (let press = 0; press < 30; press += 1) {
      button(host, 'Zoom in').click();
    }
    fixture.detectChanges();
    expect(host.querySelector('.zoom .level')?.textContent?.trim()).toBe('800%');
    expect(button(host, 'Zoom in').disabled).toBe(true);
    for (let press = 0; press < 60; press += 1) {
      button(host, 'Zoom out').click();
    }
    fixture.detectChanges();
    expect(host.querySelector('.zoom .level')?.textContent?.trim()).toBe('10%');
    expect(button(host, 'Zoom out').disabled).toBe(true);
  });

  it('fits everything drawn in view, and goes home on a blank board', () => {
    const { fixture, host } = render(null);
    button(host, 'Line').click();
    pen(host, 'pointerdown', 0, 0);
    pen(host, 'pointermove', 600, 0);
    pen(host, 'pointerup', 600, 0);
    canvas(host).dispatchEvent(new WheelEvent('wheel', { deltaX: 2000, cancelable: true }));
    pen(host, 'pointerdown', 0, 0);
    pen(host, 'pointermove', 600, 0);
    pen(host, 'pointerup', 600, 0);

    button(host, 'Fit all').click();
    fixture.detectChanges();
    expect(host.querySelector('.zoom .level')?.textContent?.trim()).toBe('21%');

    button(host, 'Clear all').click();
    button(host, 'Fit all').click();
    fixture.detectChanges();
    expect(host.querySelector('.zoom .level')?.textContent?.trim()).toBe('100%');
  });

  it('draws an ellipse, a line, and an arrow, and a click with a shape tool draws nothing', () => {
    const { fixture, host, emitted } = render(null);
    for (const tool of ['Ellipse', 'Line', 'Arrow']) {
      button(host, tool).click();
      pen(host, 'pointerdown', 10, 10);
      pen(host, 'pointermove', 60, 40);
      pen(host, 'pointerup', 60, 40);
    }
    button(host, 'Rectangle').click();
    pen(host, 'pointerdown', 80, 80);
    pen(host, 'pointerup', 80, 80);
    fixture.detectChanges();

    button(host, 'Save').click();
    expect(emitted.saved[0]?.ink.shapes?.map((shape) => shape.kind)).toEqual([
      'ellipse',
      'line',
      'arrow',
    ]);
  });

  it('writes a text box where the board is clicked, and edits it on another click', () => {
    const { fixture, host, emitted } = render(null);
    button(host, 'Blue ink').click();
    button(host, 'Text').click();
    pen(host, 'pointerdown', 100, 120);
    pen(host, 'pointerup', 100, 120);
    fixture.detectChanges();
    const typed = host.querySelector<HTMLTextAreaElement>('.text-edit');
    expect(typed).not.toBeNull();
    set(fixture, typed as HTMLTextAreaElement, 'Pay first');
    typed?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(host.querySelector('.text-edit')).toBeNull();

    pen(host, 'pointerdown', 105, 125);
    pen(host, 'pointerup', 105, 125);
    fixture.detectChanges();
    const again = host.querySelector<HTMLTextAreaElement>('.text-edit');
    expect(again?.value).toBe('Pay first');
    set(fixture, again as HTMLTextAreaElement, 'Pay, then ship');
    again?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();

    button(host, 'Save').click();
    expect(emitted.saved[0]?.ink.shapes).toEqual([
      { kind: 'text', colour: '#1d4ed8', size: 24, from: [100, 120], text: 'Pay, then ship' },
    ]);
  });

  it('keeps keys typed before the text box takes focus as its words, not tool keys', () => {
    const { fixture, host, emitted } = render(null);
    button(host, 'Text').click();
    pen(host, 'pointerdown', 40, 50);
    pen(host, 'pointerup', 40, 50);
    for (const key of ['P', 'l', 'a', 'n', 'Enter']) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    }
    fixture.detectChanges();

    expect(button(host, 'Text').getAttribute('aria-pressed')).toBe('true');
    button(host, 'Save').click();
    expect(emitted.saved[0]?.ink.shapes).toEqual([
      { kind: 'text', colour: '#1f2937', size: 24, from: [40, 50], text: 'Plan' },
    ]);
  });

  it('erases whole strokes and shapes, and undoes, redoes, and clears all in steps', () => {
    const { fixture, host, emitted } = render(null);
    draw(fixture);
    button(host, 'Rectangle').click();
    pen(host, 'pointerdown', 200, 200);
    pen(host, 'pointermove', 300, 260);
    pen(host, 'pointerup', 300, 260);
    fixture.detectChanges();
    expect(button(host, 'Redo').disabled).toBe(true);

    button(host, 'Eraser').click();
    pen(host, 'pointerdown', 30, 45);
    pen(host, 'pointerup', 30, 45);
    fixture.detectChanges();
    button(host, 'Clear all').click();
    fixture.detectChanges();
    expect(button(host, 'Clear all').disabled).toBe(true);

    button(host, 'Undo').click();
    fixture.detectChanges();
    button(host, 'Save').click();
    expect(emitted.saved[0]?.ink).toMatchObject({ strokes: [], shapes: [{ kind: 'rect' }] });

    button(host, 'Undo').click();
    fixture.detectChanges();
    expect(button(host, 'Redo').disabled).toBe(false);
    button(host, 'Save').click();
    expect(emitted.saved[1]?.ink.strokes).toHaveLength(1);

    button(host, 'Redo').click();
    button(host, 'Redo').click();
    fixture.detectChanges();
    expect(button(host, 'Save').disabled).toBe(true);
  });

  it('undoes and redoes from the keyboard, and keys typed in a field stay words', () => {
    const { fixture, host, emitted } = render(null);
    draw(fixture);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
    fixture.detectChanges();
    expect(button(host, 'Save').disabled).toBe(true);
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true }),
    );
    fixture.detectChanges();
    expect(button(host, 'Save').disabled).toBe(false);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }));
    fixture.detectChanges();
    expect(button(host, 'Rectangle').getAttribute('aria-pressed')).toBe('true');
    field(host, 'Title').dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
    fixture.detectChanges();
    expect(button(host, 'Rectangle').getAttribute('aria-pressed')).toBe('true');

    button(host, 'Save').click();
    expect(emitted.saved).toHaveLength(1);
  });

  it('selects an item and moves it, or deletes it with the Delete key', () => {
    const { fixture, host, emitted } = render(null);
    button(host, 'Line').click();
    pen(host, 'pointerdown', 100, 100);
    pen(host, 'pointermove', 200, 100);
    pen(host, 'pointerup', 200, 100);
    button(host, 'Select and move').click();
    pen(host, 'pointerdown', 150, 101);
    pen(host, 'pointermove', 160, 131);
    pen(host, 'pointerup', 160, 131);
    fixture.detectChanges();

    button(host, 'Save').click();
    expect(emitted.saved[0]?.ink.shapes).toEqual([
      { kind: 'line', colour: '#1f2937', width: 4, from: [110, 130], to: [210, 130] },
    ]);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
    fixture.detectChanges();
    expect(button(host, 'Save').disabled).toBe(true);
  });

  it('opens a stored sketch with its title, board, card, ink, and its chat tag', () => {
    const { host, emitted } = render(stored);

    expect(field(host, 'Title').value).toBe('Checkout flow');
    expect(field(host, 'Board').value).toBe('shop');
    expect(field(host, 'Card').value).toBe('pay');
    expect(host.querySelector('.tag code')?.textContent).toBe('@sketch/Checkout flow');
    expect(host.querySelector('.hint')).toBeNull();

    button(host, 'Save').click();
    expect(emitted.saved[0]?.ink.strokes).toEqual(stored.ink.strokes);
    expect(emitted.saved[0]).toMatchObject({ boardId: 'shop', cardId: 'pay' });
  });

  it('reads a page saved before the board as world units: its ink stays where it was drawn', () => {
    const old: Sketch = {
      ...stored,
      ink: {
        width: 640,
        height: 480,
        strokes: [
          {
            colour: '#1f2937',
            erase: false,
            points: [
              [20, 30, 3.04],
              [600, 450, 3.04],
            ],
          },
          { colour: '#1f2937', erase: true, points: [[300, 240, 3.04]] },
        ],
      },
    };
    const { fixture, host, emitted } = render(old);
    expect(host.querySelector('.zoom .level')?.textContent?.trim()).toBe('100%');
    pen(host, 'pointerdown', 20, 30);
    pen(host, 'pointerup', 20, 30);
    fixture.detectChanges();

    button(host, 'Save').click();
    expect(emitted.saved[0]?.ink).toMatchObject({
      width: 640,
      height: 480,
      strokes: [...old.ink.strokes, { erase: false }],
      shapes: [],
    });
  });

  it('alternates a redrawn page between the sketch and its diagram, in the pad', () => {
    const { fixture, host } = render(redrawn);

    expect(host.querySelector('fauve-mermaid')).toBeNull();
    expect(host.querySelector('canvas')?.getAttribute('aria-hidden')).toBeNull();

    button(host, 'Diagram').click();
    fixture.detectChanges();

    expect(host.querySelector('fauve-mermaid')).not.toBeNull();
    expect(host.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.textContent).toContain('redrawn by Builder');
    expect(host.querySelector('.ink')).toBeNull();

    button(host, 'Sketch').click();
    fixture.detectChanges();

    expect(host.querySelector('fauve-mermaid')).toBeNull();
    expect(host.querySelector('.ink')).not.toBeNull();
    expect(host.querySelector('canvas')?.getAttribute('aria-hidden')).toBeNull();
  });

  it('opens on the diagram when that is the view it was asked for', () => {
    const { host } = render(redrawn, { startView: 'diagram' });

    expect(host.querySelector('fauve-mermaid')).not.toBeNull();
  });

  it('stays on the sketch when a diagram is asked for and none was drawn', () => {
    const { host } = render(stored, { startView: 'diagram' });

    expect(host.querySelector('fauve-mermaid')).toBeNull();
    expect(host.querySelector('.ink')).not.toBeNull();
  });

  it('moves to the diagram when the face is asked for while the pad is open', () => {
    const { fixture, host } = render(redrawn);
    expect(host.querySelector('fauve-mermaid')).toBeNull();

    fixture.componentRef.setInput('startView', 'diagram');
    fixture.detectChanges();

    expect(host.querySelector('fauve-mermaid')).not.toBeNull();
  });

  it('leads the head with a labelled View switch, before the title and the board', () => {
    const { host } = render(redrawn);
    const head = host.querySelector('header.head');
    const views = head?.querySelector('[role="group"]');
    const labelId = views?.getAttribute('aria-labelledby');

    expect(labelId ? host.querySelector(`#${labelId}`)?.textContent?.trim() : null).toBe('View');
    const fields = [...(head?.querySelectorAll(':scope > .field') ?? [])];
    expect(fields[0]?.contains(views ?? null)).toBe(true);
    expect(fields[1]?.textContent).toContain('Title');
  });

  it('offers no diagram view on a page no golem drew one for', () => {
    const { host } = render(stored);

    expect(() => button(host, 'Diagram')).toThrow();
    expect(() => button(host, 'Sketch')).toThrow();
  });

  it('keeps the pad’s own switch when the face it was asked for does not move', () => {
    const { fixture, host } = render(redrawn, { startView: 'diagram' });
    expect(host.querySelector('fauve-mermaid')).not.toBeNull();

    button(host, 'Sketch').click();
    fixture.detectChanges();

    expect(host.querySelector('fauve-mermaid')).toBeNull();
    expect(host.querySelector('.ink')).not.toBeNull();
  });

  it('copies the diagram source from the pad', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { fixture, host } = render(redrawn, { startView: 'diagram' });

    button(host, 'Copy source').click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(writeText).toHaveBeenLastCalledWith(redrawn.diagram);
    expect(host.querySelector('.copy-status')?.textContent?.trim()).toBe('Copied');
    expect(host.querySelector('.when button')?.textContent?.trim()).toBe('Copied');
  });

  it('says a refused copy in the pad too, and gives the button its text back after a moment', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { fixture, host } = render(redrawn, { startView: 'diagram' });

    button(host, 'Copy source').click();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(host.querySelector('.copy-status')?.textContent?.trim()).toBe('Copied');

    await vi.advanceTimersByTimeAsync(2000);
    fixture.detectChanges();
    expect(button(host, 'Copy source')).toBeTruthy();
    expect(host.querySelector('.copy-status')?.textContent?.trim()).toBe('');

    writeText.mockRejectedValueOnce(new Error('denied'));
    button(host, 'Copy source').click();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(button(host, 'Copy failed')).toBeTruthy();
    expect(host.querySelector('.copy-status')?.textContent?.trim()).toBe('Copy failed');
  });

  it('takes a sketch off its card when it moves to another board, and off both with no board', () => {
    const { fixture, host, emitted } = render(stored);

    set(fixture, field(host, 'Board'), 'blog');
    expect(field(host, 'Card').value).toBe('');
    set(fixture, field(host, 'Board'), '');
    button(host, 'Save').click();

    expect(emitted.boardPicked).toEqual(['shop', 'blog', null]);
    expect(emitted.saved[0]).toMatchObject({ boardId: null, cardId: null });
  });

  it('sends a saved page to a golem, and asks for action cards only on a board', () => {
    const { fixture, host, emitted } = render(null);
    draw(fixture);
    button(host, 'Send to an agent').click();
    fixture.detectChanges();

    const cards = [...host.querySelectorAll<HTMLButtonElement>('.mode')][0];
    expect(cards?.disabled).toBe(true);
    expect(cards?.textContent).toContain('Put the sketch on a board first');
    set(fixture, field(host, 'Agent'), 'g2');
    set(fixture, field(host, 'Anything to add'), ' the risks ');
    button(host, 'Save and draw it cleanly').click();
    expect(emitted.sent.map((request) => request.send)).toEqual([
      { golemId: 'g2', mode: 'diagram', note: 'the risks' },
    ]);

    set(fixture, field(host, 'Board'), 'shop');
    [...host.querySelectorAll<HTMLButtonElement>('.mode')][0]?.click();
    fixture.detectChanges();
    button(host, 'Save and turn into cards').click();
    expect(emitted.sent[1]).toMatchObject({
      draft: { boardId: 'shop' },
      send: { golemId: 'g2', mode: 'cards' },
    });
  });

  it('shows To Mermaid in the toolbar, on once a stroke is drawn, and asks for a diagram with no golem', () => {
    const { fixture, host, emitted } = render(null);
    const toolbar = host.querySelector('[role="toolbar"]') as HTMLElement;

    expect(button(toolbar, 'To Mermaid').disabled).toBe(true);
    draw(fixture);
    expect(button(toolbar, 'To Mermaid').disabled).toBe(false);

    button(toolbar, 'To Mermaid').click();
    fixture.componentRef.setInput('starting', true);
    fixture.detectChanges();
    expect(emitted.sent).toHaveLength(0);
    expect(emitted.mermaid).toHaveLength(1);
    expect(emitted.mermaid[0]?.imagePng).toBe('AAAA');
    expect(host.querySelector('.drawn')).not.toBeNull();
  });

  it('does not depend on the golem picked under Send to a golem, nor on any golem at all', () => {
    const { fixture, host, emitted } = render(null, { startBoardId: 'shop', golems: [] });
    draw(fixture);

    button(host, 'To Mermaid').click();
    expect(emitted.mermaid).toHaveLength(1);
    expect(emitted.sent).toHaveLength(0);
  });

  it('keeps To Mermaid off while the page cannot be saved', () => {
    const { fixture, host } = render(null);
    draw(fixture);
    set(fixture, field(host, 'Title'), '   ');

    expect(button(host, 'To Mermaid').disabled).toBe(true);
  });

  it('shows a spinner and Generating… while the diagram is drawn, and allows no second click', () => {
    const { fixture, host, emitted } = render(stored, { starting: true });

    const generating = host.querySelector('.to-mermaid') as HTMLButtonElement;
    expect(generating.disabled).toBe(true);
    expect(generating.textContent?.trim()).toBe('Generating…');
    expect(generating.getAttribute('aria-busy')).toBe('true');
    expect(generating.querySelector('.spinner')).not.toBeNull();
    generating.click();
    expect(emitted.mermaid).toHaveLength(0);

    fixture.componentRef.setInput('starting', false);
    fixture.componentRef.setInput('sketch', { ...stored, diagramStatus: 'pending' });
    fixture.detectChanges();
    expect((host.querySelector('.to-mermaid') as HTMLButtonElement).disabled).toBe(true);

    button(host, 'Diagram').click();
    fixture.detectChanges();
    expect(host.querySelector('.drawn [role="status"]')?.textContent).toContain(
      'Generating the Mermaid diagram…',
    );
  });

  it('draws the diagram on its own once the run is done', () => {
    const { fixture, host } = render(
      { ...stored, diagramStatus: 'pending' },
      { startView: 'diagram' },
    );
    expect(host.querySelector('.drawn .spinner')).not.toBeNull();
    expect(host.querySelector('fauve-mermaid')).toBeNull();

    fixture.componentRef.setInput('sketch', {
      ...stored,
      mode: 'diagram',
      diagram: 'flowchart LR\n  A --> B',
      diagramStatus: 'done',
    });
    fixture.detectChanges();

    expect(host.querySelector('.drawn .spinner')).toBeNull();
    expect(host.querySelector('fauve-mermaid')).not.toBeNull();
    expect(host.textContent).toContain('drawn by Fauve');
  });

  it('shows why a run failed, with Retry', () => {
    const { fixture, host, emitted } = render(
      {
        ...stored,
        diagramStatus: 'failed',
        diagramError: 'The model answered without a Mermaid diagram',
      },
      { startView: 'diagram' },
    );

    const alert = host.querySelector('.drawn [role="alert"]');
    expect(alert?.textContent).toContain('The diagram could not be drawn.');
    expect(alert?.textContent).toContain('The model answered without a Mermaid diagram');

    button(host, 'Retry').click();
    fixture.detectChanges();
    expect(emitted.mermaid).toHaveLength(1);
  });

  it('deletes a stored sketch only after the owner confirms', () => {
    const { fixture, host, emitted } = render(stored);

    button(host, 'Delete').click();
    fixture.detectChanges();
    expect(host.textContent).toContain('Delete this sketch?');
    expect(emitted.removed).toBe(0);
    button(host.querySelector('fauve-confirm-dialog') as HTMLElement, 'Delete').click();

    expect(emitted.removed).toBe(1);
  });

  it('closes a page with nothing unsaved at once, from Cancel or Escape', () => {
    const { host, emitted } = render(stored);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    button(host, 'Cancel').click();

    expect(emitted.closed).toBe(2);
  });

  it('keeps unsaved ink from Escape, and asks before Cancel throws it away', () => {
    const { fixture, host, emitted } = render(stored);
    draw(fixture);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    button(host, 'Cancel').click();
    fixture.detectChanges();
    expect(emitted.closed).toBe(0);
    expect(host.textContent).toContain('Close without saving?');

    button(host.querySelector('fauve-confirm-dialog') as HTMLElement, 'Close').click();
    expect(emitted.closed).toBe(1);
  });

  it('holds its buttons while the gateway takes the page, and shows why a save failed', () => {
    const { fixture, host, emitted } = render(stored, { busy: true, problem: 'The card is gone' });

    expect(button(host, 'Saving…').disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('The card is gone');
    button(host, 'Cancel').click();
    fixture.detectChanges();
    expect(emitted.closed).toBe(0);
  });
});
