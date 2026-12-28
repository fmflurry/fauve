import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { BoardSummary } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ProjectFocusState,
  emptyFocus,
  projectFocusKey,
} from '@/modules/bots/core/rules/project-focus';
import { ProjectFocusPicker } from '@/modules/bots/presentation/project-focus/project-focus.component';

const at = '2026-12-01T10:00:00.000Z';

function board(id: string, name: string, scope: 'personal' | 'work'): BoardSummary {
  return {
    id,
    name,
    description: '',
    autoRun: false,
    defaultGolemId: null,
    scope,
    color: null,
    manualGolemIds: [],
    golemIds: [],
    channelId: null,
    createdAt: at,
    updatedAt: at,
    counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
    blockedCount: 0,
  };
}

function render(): ComponentFixture<ProjectFocusPicker> {
  localStorage.removeItem(projectFocusKey);
  TestBed.configureTestingModule({ imports: [ProjectFocusPicker] });
  const fixture = TestBed.createComponent(ProjectFocusPicker);
  fixture.componentRef.setInput('boards', [
    board('shop', 'Shop', 'personal'),
    board('crm', 'CRM', 'work'),
  ]);
  fixture.detectChanges();
  return fixture;
}

function button(fixture: ComponentFixture<ProjectFocusPicker>, text: string): HTMLButtonElement {
  const found = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim().startsWith(text),
  );
  if (found === undefined) {
    throw new Error(`no button ${text}`);
  }
  return found;
}

describe('ProjectFocusPicker', () => {
  afterEach(() => {
    localStorage.removeItem(projectFocusKey);
    TestBed.resetTestingModule();
  });

  it('switches with the quick filters and says what is in focus', () => {
    const fixture = render();
    const state = TestBed.inject(ProjectFocusState);
    expect(button(fixture, 'Focus:').textContent).toContain('All projects');
    button(fixture, 'Work').click();
    fixture.detectChanges();
    expect(state.focus()).toEqual({ scope: 'work', boardIds: [] });
    expect(button(fixture, 'Focus:').textContent).toContain('Work');
    expect(button(fixture, 'Work').getAttribute('aria-pressed')).toBe('true');
    button(fixture, 'All').click();
    expect(state.focus()).toEqual(emptyFocus);
  });

  it('picks projects from its list, says when it opens, and clears', () => {
    const fixture = render();
    const state = TestBed.inject(ProjectFocusState);
    let opened = 0;
    fixture.componentInstance.listOpened.subscribe(() => (opened += 1));
    button(fixture, 'Focus:').click();
    fixture.detectChanges();
    expect(opened).toBe(1);
    const boxes = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>(
      '.list input[type="checkbox"]',
    );
    boxes[1]?.click();
    fixture.detectChanges();
    expect(state.focus()).toEqual({ scope: 'all', boardIds: ['crm'] });
    expect(button(fixture, 'Focus:').textContent).toContain('CRM');
    button(fixture, 'Show every project').click();
    expect(state.focus()).toEqual(emptyFocus);
  });
});
