import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
  Board,
  BoardSummary,
  CreateSketchRequest,
  SendSketchRequest,
  Sketch,
  SketchSummary,
  UpdateSketchRequest,
} from '@fauve/shared';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { SketchesUseCase } from '@/modules/bots/application/use-cases/sketches.use-case';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';
import { SketchEditor } from '@/modules/bots/presentation/sketch-editor/sketch-editor.component';

const at = '2026-11-26T10:00:00.000Z';

const shop: Board = {
  id: 'shop',
  name: 'Shop',
  description: '',
  context: '',
  autoRun: false,
  defaultGolemId: null,
  scope: 'personal',
  color: null,
  manualGolemIds: [],
  golemIds: [],
  channelId: null,
  createdAt: at,
  updatedAt: at,
  counts: { backlog: 1, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
  blockedCount: 0,
  cards: [
    {
      id: 'pay',
      boardId: 'shop',
      title: 'Payment',
      description: '',
      column: 'backlog',
      priority: 'normal',
      tags: [],
      golemId: null,
      dependsOn: [],
      position: 0,
      runCount: 0,
      lastRun: null,
      createdAt: at,
      updatedAt: at,
      archivedAt: null,
      attachments: [],
    },
  ],
};

const stored: Sketch = {
  id: 's1',
  title: 'Checkout flow',
  boardId: null,
  boardName: null,
  cardId: null,
  cardTitle: null,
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

class FakePort extends SketchesPort {
  sketch: Sketch = stored;
  missing = false;
  sendFails = false;
  diagramFails = false;
  listed: SketchSummary[] = [];
  readonly calls: unknown[][] = [];

  list(): Observable<SketchSummary[]> {
    return of(this.listed);
  }
  diagram(id: string): Observable<Sketch> {
    this.calls.push(['diagram', id]);
    if (!this.diagramFails) {
      this.listed = this.listed.map((sketch) =>
        sketch.id === id ? { ...sketch, diagramStatus: 'pending', diagramError: null } : sketch,
      );
    }
    return this.diagramFails
      ? throwError(() => new Error('This gateway cannot draw a diagram'))
      : of({ ...this.sketch, id, diagramStatus: 'pending' as const });
  }
  get(id: string): Observable<Sketch> {
    this.calls.push(['get', id]);
    return this.missing ? throwError(() => new Error('Sketch not found')) : of(this.sketch);
  }
  create(request: CreateSketchRequest): Observable<Sketch> {
    this.calls.push(['create', request.title, request.boardId, request.cardId]);
    return of({ ...stored, id: 'new', title: request.title });
  }
  update(id: string, patch: UpdateSketchRequest): Observable<Sketch> {
    this.calls.push(['update', id, patch.title]);
    return of({ ...stored, id, title: patch.title ?? stored.title });
  }
  remove(id: string): Observable<void> {
    this.calls.push(['remove', id]);
    return of(undefined);
  }
  send(id: string, request: SendSketchRequest): Observable<void> {
    this.calls.push(['send', id, request]);
    return this.sendFails ? throwError(() => new Error('The agent is working')) : of(undefined);
  }
  picture(screenshotId: string): Observable<string | null> {
    this.calls.push(['picture', screenshotId]);
    return of(`blob:${screenshotId}`);
  }
}

function render(
  port: FakePort,
  inputs: Record<string, unknown> = {},
): { fixture: ComponentFixture<SketchEditor>; host: HTMLElement; done: (string | null)[] } {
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
  TestBed.configureTestingModule({
    imports: [SketchEditor],
    providers: [
      SketchesFacade,
      SketchesUseCase,
      SketchChanges,
      BoardChanges,
      { provide: SketchesPort, useValue: port },
      {
        provide: BoardsUseCase,
        useValue: {
          list: (): Observable<BoardSummary[]> => of([shop]),
          get: (): Observable<Board> => of(shop),
        },
      },
      {
        provide: BotsFacade,
        useValue: {
          bots: signal([{ id: 'g1', name: 'Builder', appearance: null }]),
          loadBots: vi.fn(),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(SketchEditor);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const done: (string | null)[] = [];
  fixture.componentInstance.done.subscribe((said) => done.push(said));
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const canvas = host.querySelector('canvas');
  if (canvas !== null) {
    Object.defineProperty(canvas, 'clientWidth', { value: 640 });
    Object.defineProperty(canvas, 'clientHeight', { value: 480 });
    canvas.width = 1280;
    canvas.height = 960;
  }
  return { fixture, host, done };
}

function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (found === undefined) {
    throw new Error(`No button ${label}`);
  }
  return found;
}

function select(host: HTMLElement, label: string): HTMLSelectElement {
  const found = [...host.querySelectorAll('label')]
    .find((entry) => entry.textContent?.trim().startsWith(label))
    ?.querySelector('select');
  if (found === null || found === undefined) {
    throw new Error(`No list ${label}`);
  }
  return found;
}

describe('SketchEditor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('opens a stored sketch and saves it as a change to that sketch', () => {
    const port = new FakePort();
    const { fixture, host, done } = render(port, { sketchId: 's1' });

    button(host, 'Save').click();
    fixture.detectChanges();

    expect(port.calls).toContainEqual(['get', 's1']);
    expect(port.calls).toContainEqual(['update', 's1', 'Checkout flow']);
    expect(done).toEqual(['Checkout flow saved']);
  });

  it('opens the pad on the diagram when that is the view it was asked for', () => {
    const port = new FakePort();
    port.sketch = { ...stored, golemId: 'g1', mode: 'diagram', diagram: 'flowchart LR' };
    const { host } = render(port, { sketchId: 's1', view: 'diagram' });

    expect(host.querySelector('fauve-mermaid')).not.toBeNull();
  });

  it('offers the boards, and the cards of the board a new page starts on', () => {
    const { host } = render(new FakePort(), { boardId: 'shop', cardId: 'pay' });

    expect([...select(host, 'Board').options].map((option) => option.textContent?.trim())).toEqual([
      'Not on a board',
      'Shop',
    ]);
    expect([...select(host, 'Card').options].map((option) => option.textContent?.trim())).toEqual([
      'Not on a card',
      'Payment',
    ]);
    expect(select(host, 'Card').value).toBe('pay');
  });

  it('saves the page, then sends it to the golem, and says where the answer lands', () => {
    const port = new FakePort();
    const { fixture, host, done } = render(port, { sketchId: 's1' });
    button(host, 'Send to an agent').click();
    fixture.detectChanges();

    button(host, 'Save and draw it cleanly').click();
    fixture.detectChanges();

    expect(port.calls.slice(-2)).toEqual([
      ['update', 's1', 'Checkout flow'],
      ['send', 's1', { golemId: 'g1', mode: 'diagram' }],
    ]);
    expect(done).toEqual(["Checkout flow sent to Builder. Its answer lands in Builder's chat."]);
  });

  it('keeps the pad open with the reason when the golem cannot take the page', () => {
    const port = new FakePort();
    port.sendFails = true;
    const { fixture, host, done } = render(port, { sketchId: 's1' });
    button(host, 'Send to an agent').click();
    fixture.detectChanges();

    button(host, 'Save and draw it cleanly').click();
    fixture.detectChanges();

    expect(done).toEqual([]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('The agent is working');
    expect(button(host, 'Save').disabled).toBe(false);
  });

  it('To Mermaid saves the page, has the gateway draw it with no golem, and shows the run until the diagram lands', () => {
    const port = new FakePort();
    const { fixture, host, done } = render(port, { sketchId: 's1' });
    const mermaidButton = (): HTMLButtonElement =>
      host.querySelector('.to-mermaid') as HTMLButtonElement;

    mermaidButton().click();
    fixture.detectChanges();

    expect(port.calls.slice(-2)).toEqual([
      ['update', 's1', 'Checkout flow'],
      ['diagram', 's1'],
    ]);
    expect(port.calls.some((call) => call[0] === 'send')).toBe(false);
    expect(done).toEqual([]);
    expect(host.querySelector('.drawn .spinner')).not.toBeNull();
    expect(host.querySelector('.drawn [role="status"]')?.textContent).toContain(
      'Generating the Mermaid diagram…',
    );
    expect(host.querySelector('fauve-mermaid')).toBeNull();
    button(host, 'Sketch').click();
    fixture.detectChanges();
    expect(mermaidButton().disabled).toBe(true);
    expect(mermaidButton().textContent?.trim()).toBe('Generating…');
    button(host, 'Diagram').click();
    fixture.detectChanges();

    port.listed = [
      {
        ...stored,
        mode: 'diagram',
        diagram: 'flowchart LR\n  Cart --> Pay',
        diagramStatus: 'done',
        updatedAt: '2026-11-26T10:01:00.000Z',
      },
    ];
    TestBed.inject(SketchChanges).tell();
    fixture.detectChanges();

    expect(host.querySelector('fauve-mermaid')).not.toBeNull();
    expect(host.querySelector('.drawn .spinner')).toBeNull();
    expect(host.textContent).toContain('drawn by Fauve');
    button(host, 'Sketch').click();
    fixture.detectChanges();
    expect(mermaidButton().disabled).toBe(false);
    expect(mermaidButton().textContent?.trim()).toBe('To Mermaid');
  });

  it('shows a failed run with its reason and a Retry that starts it again', () => {
    const port = new FakePort();
    port.sketch = {
      ...stored,
      diagramStatus: 'failed',
      diagramError: 'The agent is not signed in',
    };
    port.listed = [
      { ...stored, diagramStatus: 'failed', diagramError: 'The agent is not signed in' },
    ];
    const { fixture, host } = render(port, { sketchId: 's1', view: 'diagram' });

    const alert = host.querySelector('.drawn [role="alert"]');
    expect(alert?.textContent).toContain('The diagram could not be drawn.');
    expect(alert?.textContent).toContain('The agent is not signed in');

    button(host, 'Retry').click();
    fixture.detectChanges();

    expect(port.calls.at(-1)).toEqual(['diagram', 's1']);
    expect(host.querySelector('.drawn [role="status"]')?.textContent).toContain(
      'Generating the Mermaid diagram…',
    );
  });

  it('keeps showing a pending run when the pad opens again', () => {
    const port = new FakePort();
    port.sketch = { ...stored, diagramStatus: 'pending' };
    port.listed = [{ ...stored, diagramStatus: 'pending' }];
    const { host } = render(port, { sketchId: 's1' });

    const toMermaid = host.querySelector('.to-mermaid') as HTMLButtonElement;
    expect(toMermaid.disabled).toBe(true);
    expect(toMermaid.textContent?.trim()).toBe('Generating…');
  });

  it('says why when the gateway cannot start the diagram, and lets the owner try again', () => {
    const port = new FakePort();
    port.diagramFails = true;
    const { fixture, host, done } = render(port, { sketchId: 's1' });

    (host.querySelector('.to-mermaid') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(done).toEqual([]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'This gateway cannot draw a diagram',
    );
    expect((host.querySelector('.to-mermaid') as HTMLButtonElement).disabled).toBe(false);
  });

  it('deletes the sketch once the owner confirms', () => {
    const port = new FakePort();
    const { fixture, host, done } = render(port, { sketchId: 's1' });

    button(host, 'Delete').click();
    fixture.detectChanges();
    button(host.querySelector('fauve-confirm-dialog') as HTMLElement, 'Delete').click();

    expect(port.calls).toContainEqual(['remove', 's1']);
    expect(done).toEqual(['Checkout flow deleted']);
  });

  it('reads the picture under the ink of a page stored before its ink was kept', () => {
    const port = new FakePort();
    port.sketch = {
      ...stored,
      baseScreenshotId: 'shot-old',
      ink: { width: 0, height: 0, strokes: [] },
    };
    const { host } = render(port, { sketchId: 's1' });

    expect(port.calls).toContainEqual(['picture', 'shot-old']);
    expect(host.querySelector('fauve-sketch-dialog')).not.toBeNull();
    expect(host.querySelector('.hint')).toBeNull();
  });

  it('closes with the reason when the sketch is gone', () => {
    const port = new FakePort();
    port.missing = true;
    const { host, done } = render(port, { sketchId: 'gone' });

    expect(host.querySelector('fauve-sketch-dialog')).toBeNull();
    expect(done).toEqual(['Sketch not found']);
  });
});
