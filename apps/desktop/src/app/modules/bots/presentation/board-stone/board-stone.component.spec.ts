import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { mascotAppearance, type BoardCard, type Bot } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { newCardDraft } from '@/modules/bots/core/rules/board-view';
import { BoardStone } from '@/modules/bots/presentation/board-stone/board-stone.component';

const at = '2026-11-25T10:00:00.000Z';
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const golem = { id: builder, name: 'Builder', appearance: null } as Bot;
const run = {
  startedAt: at,
  finishedAt: null,
  result: null,
  error: null,
  assistantMessageId: null,
  waitingFor: null,
};

@Component({
  imports: [BoardStone],
  template: `
    <button
      fauveBoardStone
      [card]="card()"
      [golem]="golem()"
      [waits]="waits()"
      [wave]="wave()"
    ></button>
  `,
})
class Host {
  readonly card = signal<BoardCard>(newCardDraft('shop'));
  readonly golem = signal<Bot | null>(null);
  readonly waits = signal<readonly string[]>([]);
  readonly wave = signal<string | null>(null);
}

function render(
  patch: Partial<BoardCard>,
  { waits = [], wave = null }: { waits?: readonly string[]; wave?: string | null } = {},
): { fixture: ComponentFixture<Host>; stone: HTMLButtonElement } {
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [{ provide: GatewayConnection, useValue: { url: () => 'http://gateway.test' } }],
  });
  const fixture = TestBed.createComponent(Host);
  const card = { ...newCardDraft('shop'), id: 'c1', title: 'Schema', ...patch };
  fixture.componentInstance.card.set(card);
  fixture.componentInstance.golem.set(card.golemId === null ? null : golem);
  fixture.componentInstance.waits.set(waits);
  fixture.componentInstance.wave.set(wave);
  fixture.detectChanges();
  const stone = (fixture.nativeElement as HTMLElement).querySelector('button');
  if (stone === null) {
    throw new Error('no stone');
  }
  return { fixture, stone };
}

const said = (element: Element | null): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const each = (stone: Element, selector: string): string[] =>
  [...stone.querySelectorAll(selector)].map(said);

describe('BoardStone', () => {
  it('says nothing that is true of every card: no normal priority, no first wave', () => {
    const { stone } = render({}, { wave: 'Wave 1' });
    expect(said(stone)).toBe('Schema');
  });

  it('shows its tags, its golem, what it waits for, and a priority worth a word', () => {
    const { stone } = render(
      { tags: ['ready', 'design'], priority: 'high', golemId: builder },
      { waits: ['Cart', 'Login'], wave: 'Wave 2' },
    );
    expect(each(stone, 'fauve-tag-sigil')).toEqual(['ready', 'design']);
    expect(each(stone, '.card-title, .waits, .golem, .wave, .priority')).toEqual([
      'Schema',
      'Waits for Cart, Login',
      'Builder',
      'Wave 2',
      'high',
    ]);
  });

  it('is cut in the stone of its golem', () => {
    const look = mascotAppearance(builder, null);
    expect(render({ golemId: builder }).stone.style.getPropertyValue('--stone')).toBe(look.color);
  });

  it('is lit by its first tag at rest', () => {
    const { stone } = render({ tags: ['ready', 'idea'] });
    expect(stone.dataset['light']).toBe('tag');
    expect(stone.style.getPropertyValue('--lit')).toBe('#63e6a4');
  });

  it('is ice as soon as one of its tags is frozen', () => {
    const { stone } = render({ tags: ['ready', 'Frozen'] });
    expect(stone.dataset['light']).toBe('frozen');
    expect(stone.style.getPropertyValue('--lit')).toBe('#86cfff');
  });

  it('is lit by the eyes of its golem while it runs, whatever its tags', () => {
    const { stone } = render({
      column: 'running',
      golemId: builder,
      tags: ['frozen'],
      lastRun: run,
    });
    expect(stone.dataset['light']).toBe('golem');
    expect(stone.style.getPropertyValue('--lit')).toBe(mascotAppearance(builder, null).eyes);
    expect(each(stone, '.golem, .state')).toEqual(['Builder', 'Running…']);
  });

  it('tells the session a running card waits on, and the checkout it is queued for', () => {
    const waiting = render({ column: 'running', lastRun: { ...run, waitingFor: '/ship' } });
    expect(said(waiting.stone)).toContain('Waiting on its session…');
    TestBed.resetTestingModule();
    const queued = render({ column: 'running', lastRun: { ...run, checkoutQueued: true } });
    expect(said(queued.stone)).toContain('Waiting for worktree…');
  });

  it('shows why it failed', () => {
    const { stone } = render({ column: 'failed', lastRun: { ...run, error: 'No permission' } });
    expect(stone.dataset['light']).toBe('failed');
    expect(each(stone, '.state.failed')).toEqual(['No permission']);
  });

  it('asks for a golem only in To do, and names the one that is gone', () => {
    expect(said(render({ column: 'todo' }).stone)).toContain('No golem');
    TestBed.resetTestingModule();
    const { fixture, stone } = render({ golemId: 'gone' });
    fixture.componentInstance.golem.set(null);
    fixture.detectChanges();
    expect(said(stone)).toContain('Deleted golem');
  });
});
