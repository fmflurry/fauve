import { TestBed } from '@angular/core/testing';
import type {
  CreateSketchRequest,
  SendSketchRequest,
  Sketch,
  SketchSummary,
  UpdateSketchRequest,
} from '@fauve/shared';
import { Observable, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { SketchesUseCase } from '@/modules/bots/application/use-cases/sketches.use-case';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';

const at = '2026-11-26T10:00:00.000Z';
const ink = { width: 640, height: 480, strokes: [] };

function summary(id: string, patch: Partial<SketchSummary> = {}): SketchSummary {
  return {
    id,
    title: `Sketch ${id}`,
    boardId: null,
    boardName: null,
    cardId: null,
    cardTitle: null,
    screenshotId: `shot-${id}`,
    mode: null,
    golemId: null,
    diagram: '',
    diagramStatus: null,
    diagramError: null,
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

function full(id: string, patch: Partial<Sketch> = {}): Sketch {
  return { ...summary(id), ink, baseScreenshotId: null, ...patch };
}

class FakePort extends SketchesPort {
  listed: SketchSummary[] = [summary('a')];
  failure: Error | null = null;
  readonly calls: unknown[][] = [];

  private answer<T>(value: T): Observable<T> {
    return this.failure === null ? of(value) : throwError(() => this.failure);
  }

  list(): Observable<SketchSummary[]> {
    this.calls.push(['list']);
    return this.answer(this.listed);
  }
  get(id: string): Observable<Sketch> {
    this.calls.push(['get', id]);
    return this.answer(full(id));
  }
  create(request: CreateSketchRequest): Observable<Sketch> {
    this.calls.push(['create', request]);
    return this.answer(full('new', { title: request.title }));
  }
  update(id: string, patch: UpdateSketchRequest): Observable<Sketch> {
    this.calls.push(['update', id, patch]);
    return this.answer(full(id, { title: patch.title ?? `Sketch ${id}` }));
  }
  remove(id: string): Observable<void> {
    this.calls.push(['remove', id]);
    this.listed = this.listed.filter((sketch) => sketch.id !== id);
    return this.answer(undefined);
  }
  send(id: string, request: SendSketchRequest): Observable<void> {
    this.calls.push(['send', id, request]);
    return this.answer(undefined);
  }
  diagram(id: string): Observable<Sketch> {
    this.calls.push(['diagram', id]);
    this.listed = this.listed.map((sketch) =>
      sketch.id === id ? { ...sketch, diagramStatus: 'pending' } : sketch,
    );
    return this.answer(full(id, { diagramStatus: 'pending' }));
  }
  picture(screenshotId: string): Observable<string | null> {
    this.calls.push(['picture', screenshotId]);
    return of(screenshotId === 'shot-gone' ? null : `blob:${screenshotId}`);
  }
}

function setup(): {
  facade: SketchesFacade;
  port: FakePort;
  sketchChanges: SketchChanges;
  boardChanges: BoardChanges;
} {
  const port = new FakePort();
  TestBed.configureTestingModule({
    providers: [
      SketchesFacade,
      SketchesUseCase,
      SketchChanges,
      BoardChanges,
      { provide: SketchesPort, useValue: port },
    ],
  });
  return {
    facade: TestBed.inject(SketchesFacade),
    port,
    sketchChanges: TestBed.inject(SketchChanges),
    boardChanges: TestBed.inject(BoardChanges),
  };
}

const lists = (port: FakePort): number => port.calls.filter((call) => call[0] === 'list').length;

describe('SketchesFacade', () => {
  it('reads the sketches once it is asked, and their titles for a chat tag', () => {
    const { facade, port } = setup();
    expect(facade.sketches()).toEqual([]);

    facade.load();

    expect(facade.sketches()).toEqual(port.listed);
    expect(facade.titles()).toEqual(['Sketch a']);
  });

  it('reads them again when the gateway says a sketch changed, and not for a board change', () => {
    const { facade, port, sketchChanges, boardChanges } = setup();
    facade.load();
    port.listed = [summary('a'), summary('b')];

    sketchChanges.tell();
    expect(facade.sketches()).toHaveLength(2);

    boardChanges.tell('shop');
    expect(lists(port)).toBe(2);
  });

  it('reads the list once for a page that only may need it, such as a chat with a tag', () => {
    const { facade, port } = setup();

    facade.ensure();
    facade.ensure();

    expect(lists(port)).toBe(1);
    expect(facade.sketches()).toEqual(port.listed);

    facade.load();
    expect(lists(port)).toBe(2);
  });

  it('stays quiet until a page asked for the list', () => {
    const { port, sketchChanges } = setup();

    sketchChanges.tell();

    expect(lists(port)).toBe(0);
  });

  it('says why the list could not be read, and keeps the one it had', () => {
    const { facade, port } = setup();
    facade.load();
    port.failure = new Error('Gateway unavailable');

    facade.load();

    expect(facade.error()).toBe('Gateway unavailable');
    expect(facade.sketches()).toHaveLength(1);
    facade.dismissError();
    expect(facade.error()).toBeNull();
  });

  it('creates a sketch with no id and updates one that has an id', () => {
    const { facade, port } = setup();
    const draft: CreateSketchRequest = { title: 'Flow', ink, imagePng: 'AAAA', boardId: 'shop' };
    const saved: Sketch[] = [];

    facade.save(null, draft, (sketch) => saved.push(sketch));
    facade.save('a', draft, (sketch) => saved.push(sketch));

    expect(port.calls.filter((call) => call[0] !== 'list')).toEqual([
      ['create', draft],
      ['update', 'a', draft],
    ]);
    expect(saved.map((sketch) => sketch.id)).toEqual(['new', 'a']);
    expect(lists(port)).toBe(2);
  });

  it('hands a failed save its reason and leaves the list alone', () => {
    const { facade, port } = setup();
    port.failure = new Error('The card is not on that board');
    const problems: string[] = [];

    facade.save(
      null,
      { title: 'Flow', ink, imagePng: 'AAAA' },
      () => undefined,
      (message) => problems.push(message),
    );

    expect(problems).toEqual(['The card is not on that board']);
    expect(lists(port)).toBe(0);
  });

  it('opens one sketch with its ink', () => {
    const { facade } = setup();
    const opened: Sketch[] = [];

    facade.read('a', (sketch) => opened.push(sketch));

    expect(opened[0]?.ink).toEqual(ink);
  });

  it('deletes a sketch from the list at once, and sends one to a golem', () => {
    const { facade, port } = setup();
    facade.load();
    let deleted = 0;
    let sent = 0;

    facade.remove('a', () => (deleted += 1));
    expect(facade.sketches().map((sketch) => sketch.id)).not.toContain('a');
    facade.send('b', { golemId: 'g1', mode: 'diagram' }, () => (sent += 1));

    expect([deleted, sent]).toEqual([1, 1]);
    expect(port.calls).toContainEqual(['remove', 'a']);
    expect(port.calls).toContainEqual(['send', 'b', { golemId: 'g1', mode: 'diagram' }]);
  });

  it('asks the gateway to draw a diagram and marks the sketch pending in the list at once', () => {
    const { facade, port } = setup();
    facade.load();
    let started: Sketch | null = null;

    facade.drawDiagram('a', (sketch) => (started = sketch));

    expect(port.calls).toContainEqual(['diagram', 'a']);
    expect(started).toMatchObject({ id: 'a', diagramStatus: 'pending' });
    expect(facade.sketches().find((sketch) => sketch.id === 'a')?.diagramStatus).toBe('pending');
  });

  it('frees the pictures it downloaded when its page leaves', () => {
    const revoke = vi.fn();
    vi.stubGlobal('URL', { revokeObjectURL: revoke });
    const { facade } = setup();
    facade.wantPictures(['shot-a', 'shot-gone']);

    TestBed.resetTestingModule();

    expect(revoke.mock.calls).toEqual([['blob:shot-a']]);
    vi.unstubAllGlobals();
  });

  it('loads each picture once, and remembers one that is gone', () => {
    const { facade, port } = setup();

    facade.wantPictures(['shot-a', 'shot-gone', null]);
    facade.wantPictures(['shot-a']);

    expect(facade.pictures()).toEqual({ 'shot-a': 'blob:shot-a', 'shot-gone': '' });
    expect(port.calls.filter((call) => call[0] === 'picture')).toHaveLength(2);
  });

  it('holds the list and each picture in its store', () => {
    const { facade } = setup();
    facade.load();
    facade.wantPictures(['shot-a', 'shot-gone']);

    expect(facade.store.get('SKETCHES')().status).toBe('Success');
    expect(facade.store.get('PICTURES')().data?.entities['shot-a']).toBe('blob:shot-a');
    expect(facade.pictures()).toEqual({ 'shot-a': 'blob:shot-a', 'shot-gone': '' });
  });

  it('starts empty on the next page, and the page that left still frees its pictures', () => {
    const revoke = vi.fn();
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = revoke;
    try {
      const { facade, port } = setup();
      facade.load();
      facade.wantPictures(['shot-a']);

      const next = TestBed.runInInjectionContext(() => new SketchesFacade());
      expect(next.sketches()).toEqual([]);
      expect(next.pictures()).toEqual({});

      TestBed.resetTestingModule();
      expect(revoke).toHaveBeenCalledWith('blob:shot-a');
      expect(lists(port)).toBe(1);
    } finally {
      URL.revokeObjectURL = original;
    }
  });
});
