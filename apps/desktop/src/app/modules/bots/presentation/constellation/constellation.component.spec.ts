import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { BoardSummary } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { ConstellationView } from '@/modules/bots/presentation/constellation/constellation.component';

const at = '2026-12-01T10:00:00.000Z';

function project(id: string, name: string, golemIds: string[], todo = 1): BoardSummary {
  return {
    id,
    name,
    description: '',
    autoRun: false,
    defaultGolemId: null,
    scope: 'personal',
    color: null,
    manualGolemIds: [],
    golemIds,
    channelId: null,
    createdAt: at,
    updatedAt: at,
    counts: { backlog: 0, todo, running: 1, review: 0, done: 0, failed: 0 },
    blockedCount: 0,
  };
}

const golems = [
  { id: 'ada', name: 'Ada' },
  { id: 'bob', name: 'Bob' },
];

function render(): ComponentFixture<ConstellationView> {
  TestBed.configureTestingModule({ imports: [ConstellationView] });
  const fixture = TestBed.createComponent(ConstellationView);
  fixture.componentRef.setInput('projects', [
    project('shop', 'Shop', ['ada', 'bob'], 2),
    project('blog', 'Blog', ['bob']),
  ]);
  fixture.componentRef.setInput('golems', golems);
  fixture.detectChanges();
  return fixture;
}

function node(fixture: ComponentFixture<ConstellationView>, label: string): SVGGElement {
  const found = (fixture.nativeElement as HTMLElement).querySelector<SVGGElement>(
    `g.node[aria-label^="${label}"]`,
  );
  if (found === null) {
    throw new Error(`no node ${label}`);
  }
  return found;
}

describe('ConstellationView', () => {
  it('draws a star per project and a node per golem, with the shared golem as a bridge', () => {
    const fixture = render();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('g.node.project')).toHaveLength(2);
    expect(root.querySelectorAll('g.node.golem')).toHaveLength(2);
    expect(root.querySelectorAll('.links line')).toHaveLength(3);
    expect(node(fixture, 'Agent Bob').classList).toContain('bridge');
    expect(node(fixture, 'Agent Ada').classList).not.toContain('bridge');
    expect(node(fixture, 'Project Shop').getAttribute('aria-label')).toBe(
      'Project Shop: 3 active cards, 2 agents',
    );
    expect(root.querySelector('svg')?.getAttribute('viewBox')).toMatch(/^-?[\d.]+ -?[\d.]+ /);
  });

  it('tells which project or golem was picked, by click or by key', () => {
    const fixture = render();
    const projects: string[] = [];
    const picked: string[] = [];
    fixture.componentInstance.projectPicked.subscribe((id) => projects.push(id));
    fixture.componentInstance.golemPicked.subscribe((id) => picked.push(id));
    node(fixture, 'Project Blog').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    node(fixture, 'Agent Ada').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    expect(projects).toEqual(['blog']);
    expect(picked).toEqual(['ada']);
  });

  it('zooms with its buttons and fits again', () => {
    const fixture = render();
    const root = fixture.nativeElement as HTMLElement;
    const svg = root.querySelector('svg');
    const fitted = svg?.getAttribute('viewBox');
    root.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')?.click();
    fixture.detectChanges();
    const closer = svg?.getAttribute('viewBox') ?? '';
    expect(closer).not.toBe(fitted);
    expect(Number(closer.split(' ')[2])).toBeLessThan(Number(fitted?.split(' ')[2]));
    root.querySelector<HTMLButtonElement>('button[aria-label="Fit the constellation"]')?.click();
    fixture.detectChanges();
    expect(svg?.getAttribute('viewBox')).toBe(fitted);
  });

  it('pans on a drag, and the click that ends a drag opens nothing', () => {
    const fixture = render();
    const root = fixture.nativeElement as HTMLElement;
    const svg = root.querySelector('svg');
    if (svg === null) {
      throw new Error('no svg');
    }
    const projects: string[] = [];
    fixture.componentInstance.projectPicked.subscribe((id) => projects.push(id));
    const before = svg.getAttribute('viewBox');
    const pointer = (type: string, x: number) =>
      svg.dispatchEvent(
        Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 10 }), {
          pointerId: 1,
        }),
      );
    pointer('pointerdown', 10);
    pointer('pointermove', 60);
    pointer('pointerup', 60);
    fixture.detectChanges();
    expect(svg.getAttribute('viewBox')).not.toBe(before);
    node(fixture, 'Project Shop').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(projects).toEqual([]);
    node(fixture, 'Project Shop').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(projects).toEqual(['shop']);
  });
});
