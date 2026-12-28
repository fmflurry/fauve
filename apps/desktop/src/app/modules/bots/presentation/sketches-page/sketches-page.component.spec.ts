import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Board, BoardSummary, Sketch, SketchSummary } from '@fauve/shared';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';
import { PlaceStage } from '@/modules/bots/core/rules/places';
import { SketchesPage } from '@/modules/bots/presentation/sketches-page/sketches-page.component';

const at = '2026-11-26T10:00:00.000Z';

function sketch(id: string, patch: Partial<SketchSummary> = {}): SketchSummary {
  return {
    id,
    title: id,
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

class FakeSketches {
  listed: SketchSummary[] = [
    sketch('Loose idea'),
    sketch('Checkout flow', {
      boardId: 'shop',
      boardName: 'Shop',
      golemId: 'g1',
      diagram: 'flowchart LR',
    }),
    sketch('Payment states', {
      boardId: 'shop',
      boardName: 'Shop',
      cardId: 'pay',
      cardTitle: 'Payment',
    }),
  ];
  failure: Error | null = null;
  readonly removed: string[] = [];

  list(): Observable<SketchSummary[]> {
    return this.failure === null ? of(this.listed) : throwError(() => this.failure);
  }
  get(id: string): Observable<Sketch> {
    const found = this.listed.find((entry) => entry.id === id) ?? sketch(id);
    return of({
      ...found,
      baseScreenshotId: null,
      ink: {
        width: 640,
        height: 480,
        strokes: [{ colour: '#1f2937', erase: false, points: [[10, 10, 2]] }],
      },
    });
  }
  remove(id: string): Observable<void> {
    this.removed.push(id);
    this.listed = this.listed.filter((entry) => entry.id !== id);
    return of(undefined);
  }
  picture(screenshotId: string): Observable<string | null> {
    return of(screenshotId === 'shot-Loose idea' ? null : `blob:${screenshotId}`);
  }
}

const noBoards = {
  list: (): Observable<BoardSummary[]> => of([]),
  get: (): Observable<Board> => throwError(() => new Error('no board')),
};

async function open(
  fake = new FakeSketches(),
  url = '/sketches',
): Promise<{ harness: RouterTestingHarness; host: HTMLElement; fake: FakeSketches }> {
  TestBed.configureTestingModule({
    imports: [SketchesPage],
    providers: [
      provideRouter([
        {
          path: 'sketches',
          component: SketchesPage,
          children: [
            { path: '', children: [] },
            { path: ':sketchId', children: [] },
          ],
        },
      ]),
      BoardChanges,
      SketchChanges,
      { provide: BoardsUseCase, useValue: noBoards },
      {
        provide: BotsFacade,
        useValue: {
          bots: signal([{ id: 'g1', name: 'Builder', appearance: null }]),
          loadBots: vi.fn(),
        },
      },
    ],
  });
  TestBed.overrideProvider(SketchesPort, { useValue: fake });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url, SketchesPage);
  harness.detectChanges();
  const host = harness.routeNativeElement;
  if (host === null) {
    throw new Error('the page did not render');
  }
  return { harness, host, fake };
}

function button(host: ParentNode, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent?.replace(/\s+/g, ' ').trim() === label,
  );
  if (found === undefined) {
    throw new Error(`No button ${label}`);
  }
  return found;
}

const titles = (host: HTMLElement): (string | undefined)[] =>
  [...host.querySelectorAll('.tile .name')].map((name) => name.textContent?.trim());

describe('SketchesPage', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows every sketch with where it sits, on a board, on a card, or on neither', async () => {
    const { host } = await open();

    expect(titles(host)).toEqual(['Loose idea', 'Checkout flow', 'Payment states']);
    const where = [...host.querySelectorAll('.tile .where')].map((line) =>
      line.textContent?.split('·')[0]?.trim(),
    );
    expect(where).toEqual(['Not on a board', 'Shop', 'Shop › Payment']);
    expect(host.querySelectorAll('.tile img')).toHaveLength(2);
    expect(host.querySelector('.tile .blank')?.textContent).toContain('No picture');
    expect(host.querySelector('.tile .mark')?.textContent).toContain('Has a diagram');
  });

  it('badges a sketch whose diagram is being drawn, or whose run failed, until the list says so', async () => {
    const fake = new FakeSketches();
    fake.listed = [
      sketch('Drawing', { diagramStatus: 'pending' }),
      sketch('Broken', { diagramStatus: 'failed', diagramError: 'No diagram in the answer' }),
    ];
    const { harness, host } = await open(fake);

    const marks = [...host.querySelectorAll('.tile .mark')];
    expect(marks.map((mark) => mark.textContent?.trim())).toEqual([
      'Generating…',
      'Diagram failed',
    ]);
    expect(marks[0]?.querySelector('.spinner')).not.toBeNull();
    expect(marks[1]?.getAttribute('title')).toBe('No diagram in the answer');

    fake.listed = [
      sketch('Drawing', { diagramStatus: 'done', diagram: 'flowchart LR' }),
      sketch('Broken', { diagramStatus: 'failed', diagramError: 'No diagram in the answer' }),
    ];
    TestBed.inject(SketchChanges).tell();
    harness.detectChanges();

    expect(
      [...host.querySelectorAll('.tile .mark')].map((mark) => mark.textContent?.trim()),
    ).toEqual(['Has a diagram', 'Diagram failed']);
  });

  it('switches to the boards view, and filters the sketches by board', async () => {
    const { harness, host } = await open();

    const views = [...host.querySelectorAll<HTMLAnchorElement>('fauve-workspace-switch a')];
    expect(views.map((view) => view.getAttribute('href'))).toEqual([
      '/',
      '/boards',
      '/sketches',
      '/channels',
      '/plugins',
    ]);
    expect(views[2]?.getAttribute('aria-current')).toBe('page');

    const filters = [...host.querySelectorAll<HTMLButtonElement>('.filter')];
    expect(filters.map((entry) => entry.getAttribute('aria-label'))).toEqual([
      'All sketches, 3',
      'Not on a board, 1',
      'Shop, 2',
    ]);
    filters[1]?.click();
    harness.detectChanges();
    expect(titles(host)).toEqual(['Loose idea']);
    filters[2]?.click();
    harness.detectChanges();
    expect(titles(host)).toEqual(['Checkout flow', 'Payment states']);
  });

  it('opens the diagram of a sketch in its pad, and the pad switches back to the sketch', async () => {
    const { harness, host } = await open();
    const tile = host.querySelectorAll('.tile')[1] as HTMLElement;
    const diagram = tile.querySelector<HTMLButtonElement>('.diagram');
    expect(diagram?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(host.querySelector('fauve-mermaid')).toBeNull();

    diagram?.click();
    await harness.fixture.whenStable();
    harness.detectChanges();

    const pad = (): HTMLElement | null => host.querySelector('fauve-sketch-dialog');
    expect(pad()?.querySelector('fauve-mermaid')).not.toBeNull();
    expect(pad()?.textContent).toContain('redrawn by Builder');

    [...(pad()?.querySelectorAll<HTMLButtonElement>('.views button') ?? [])]
      .find((entry) => entry.textContent?.trim() === 'Sketch')
      ?.click();
    harness.detectChanges();
    expect(pad()?.querySelector('fauve-mermaid')).toBeNull();
    expect(pad()?.querySelector('.ink')).not.toBeNull();

    await harness.navigateByUrl('/sketches');
    harness.detectChanges();
    expect(pad()).toBeNull();
    button(host.querySelectorAll('.tile')[1] as HTMLElement, 'Edit').click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(pad()).not.toBeNull();
    expect(pad()?.querySelector('.ink')).toBeTruthy();
    expect(pad()?.querySelector('fauve-mermaid')).toBeNull();
  });

  it('offers no diagram button on a sketch no golem drew one for', async () => {
    const { host } = await open();
    const tiles = [...host.querySelectorAll('.tile')];
    const plain = tiles.find((tile) => tile.textContent?.includes('Loose idea'));

    expect(plain?.querySelector('.diagram')).toBeNull();
  });

  it('opens a sketch in the pad from its link, and closes it back to the list', async () => {
    const { harness, host } = await open(new FakeSketches(), '/sketches/Checkout flow');

    const pad = host.querySelector('fauve-sketch-dialog');
    expect(pad?.querySelector<HTMLInputElement>('label input')?.value).toBe('Checkout flow');

    button(host, 'Cancel').click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(host.querySelector('fauve-sketch-dialog')).toBeNull();
    expect(titles(host)).toHaveLength(3);
  });

  it('starts a new page on no board', async () => {
    const { harness, host } = await open();

    button(host, 'New sketch').click();
    harness.detectChanges();

    const board = [...host.querySelectorAll('fauve-sketch-dialog label')]
      .find((label) => label.textContent?.trim().startsWith('Board'))
      ?.querySelector('select');
    expect(board?.value).toBe('');
  });

  it('deletes a sketch only after the owner confirms, and says so', async () => {
    const { harness, host, fake } = await open();
    const tile = host.querySelectorAll('.tile')[1] as HTMLElement;

    button(tile, 'Delete').click();
    harness.detectChanges();
    expect(host.textContent).toContain('Delete Checkout flow?');
    expect(fake.removed).toEqual([]);

    button(host.querySelector('fauve-confirm-dialog') as HTMLElement, 'Delete').click();
    harness.detectChanges();
    expect(fake.removed).toEqual(['Checkout flow']);
    expect(titles(host)).toEqual(['Loose idea', 'Payment states']);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Checkout flow deleted');
  });

  it('says there is no sketch yet, and why the list could not be read', async () => {
    const empty = new FakeSketches();
    empty.listed = [];
    const { host } = await open(empty);
    expect(host.textContent).toContain('No sketch yet');
    TestBed.resetTestingModule();

    const down = new FakeSketches();
    down.failure = new Error('Gateway unavailable');
    const failed = await open(down);
    expect(failed.host.querySelector('[role="alert"]')?.textContent).toContain(
      'Gateway unavailable',
    );
  });

  it('filters beside the companion without a side panel, and lets it count them', async () => {
    TestBed.configureTestingModule({ providers: [PlaceStage] });
    const { harness, host } = await open();
    expect(host.querySelector('aside, #fauve-side-panel, fauve-side-panel-toggle')).toBeNull();
    expect(TestBed.inject(PlaceStage).talk()?.line).toContain('3 sketches');
    const filter = [...host.querySelectorAll<HTMLButtonElement>('.filters button')].find((entry) =>
      entry.textContent?.includes('Shop'),
    );
    filter?.click();
    harness.detectChanges();
    expect(filter?.getAttribute('aria-pressed')).toBe('true');
    expect(titles(host)).toEqual(['Checkout flow', 'Payment states']);
  });
});
