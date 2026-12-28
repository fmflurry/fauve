import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { activeCardCount, projectColor, type BoardSummary } from '@fauve/shared';
import {
  constellation,
  fitView,
  panView,
  zoomView,
  type ConstellationNode,
  type ViewBox,
} from '@/modules/bots/core/rules/constellation';

type Golem = { readonly id: string; readonly name: string };

const dragSlop = 4;

@Component({
  selector: 'fauve-constellation',
  template: `
    <div class="frame">
      <svg
        #surface
        class="sky"
        role="group"
        [attr.aria-label]="tr('Constellation of projects and agents')"
        [attr.viewBox]="viewBox()"
        preserveAspectRatio="xMidYMid meet"
        (pointerdown)="press($event)"
        (pointermove)="drag($event)"
        (pointerup)="release($event)"
        (pointercancel)="release($event)"
        (wheel)="wheel($event)"
      >
        <g class="links">
          @for (link of graph().links; track link.projectId + link.golemId) {
            <line
              [attr.x1]="link.x1"
              [attr.y1]="link.y1"
              [attr.x2]="link.x2"
              [attr.y2]="link.y2"
              [attr.stroke]="link.color"
              [class.dim]="selected() !== null && selected() !== link.projectId"
            />
          }
        </g>
        @for (node of graph().nodes; track node.id) {
          <g
            class="node"
            [class.project]="node.kind === 'project'"
            [class.golem]="node.kind === 'golem'"
            [class.bridge]="node.bridge"
            [class.selected]="selected() === node.id"
            [attr.transform]="'translate(' + node.x + ' ' + node.y + ')'"
            role="button"
            tabindex="0"
            [attr.aria-label]="describe(node)"
            (click)="pick(node)"
            (keydown.enter)="pick(node)"
            (keydown.space)="$event.preventDefault(); pick(node)"
          >
            @if (node.kind === 'project') {
              <circle class="halo" [attr.r]="node.r + 8" [attr.fill]="node.color" />
              <circle class="disc" [attr.r]="node.r" [attr.stroke]="node.color" />
              <path class="spark" [attr.d]="spark(node.r * 0.62)" [attr.fill]="node.color" />
              <text class="name" [attr.y]="node.r + 18">{{ node.label }}</text>
              <text class="meta" [attr.y]="node.r + 32">
                {{
                  tr(
                    '{0} active · {1} {2}',
                    node.active,
                    node.degree,
                    node.degree === 1 ? tr('agent') : tr('agents')
                  )
                }}
              </text>
            } @else {
              @if (node.bridge) {
                <circle class="ring" [attr.r]="node.r + 5" />
              }
              <circle class="body" [attr.r]="node.r" />
              <text class="initial" dy="0.35em">{{ initial(node.label) }}</text>
              <text class="name small" [attr.y]="node.r + 15">{{ node.label }}</text>
            }
          </g>
        }
      </svg>
      <div class="controls" role="group" [attr.aria-label]="tr('Zoom')">
        <button type="button" [attr.aria-label]="tr('Zoom in')" (click)="zoomBy(1.25)">+</button>
        <button type="button" [attr.aria-label]="tr('Zoom out')" (click)="zoomBy(0.8)">−</button>
        <button type="button" [attr.aria-label]="tr('Fit the constellation')" (click)="reset()">
          {{ tr('Fit') }}
        </button>
      </div>
      <p class="legend">
        <span><i class="star" aria-hidden="true"></i>{{ tr('Project') }}</span>
        <span><i class="dot" aria-hidden="true"></i>{{ tr('Agent') }}</span>
        <span><i class="ring" aria-hidden="true"></i>{{ tr('Shared by projects') }}</span>
      </p>
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-height: 0;
    }
    .frame {
      position: relative;
      height: 100%;
      min-height: 22rem;
      border: 1px solid var(--line);
      border-radius: 0.9rem;
      background:
        radial-gradient(
          circle at 30% 20%,
          color-mix(in srgb, var(--accent) 7%, transparent),
          transparent 55%
        ),
        var(--bg-raised);
      overflow: hidden;
    }
    .sky {
      width: 100%;
      height: 100%;
      min-height: 22rem;
      cursor: grab;
      touch-action: none;
      user-select: none;
    }
    .sky:active {
      cursor: grabbing;
    }
    .links line {
      stroke-width: 1.6;
      stroke-opacity: 0.55;
    }
    .links line.dim {
      stroke-opacity: 0.15;
    }
    .node {
      cursor: pointer;
      outline: none;
    }
    .halo {
      opacity: 0.16;
    }
    .disc {
      fill: var(--bg);
      stroke-width: 2.5;
    }
    .project.selected .disc,
    .node:focus-visible .disc,
    .node:focus-visible .body {
      stroke-width: 4;
    }
    .node:focus-visible .halo,
    .project.selected .halo {
      opacity: 0.32;
    }
    .body {
      fill: var(--bg);
      stroke: var(--muted);
      stroke-width: 1.5;
    }
    .golem:hover .body,
    .golem:focus-visible .body {
      stroke: var(--text);
    }
    .ring {
      fill: none;
      stroke: var(--accent);
      stroke-width: 1.8;
      stroke-dasharray: 3 3;
    }
    text {
      fill: var(--text);
      text-anchor: middle;
      font-size: 13px;
      font-weight: 600;
      paint-order: stroke;
      stroke: var(--bg-raised);
      stroke-width: 3px;
      stroke-linejoin: round;
    }
    .small {
      font-size: 11px;
      font-weight: 500;
    }
    .meta {
      fill: var(--muted);
      font-size: 11px;
      font-weight: 500;
    }
    .initial {
      font-size: 11px;
      fill: var(--text);
      stroke: none;
    }
    .controls {
      position: absolute;
      top: 0.6rem;
      right: 0.6rem;
      display: flex;
      gap: 0.3rem;
    }
    .controls button {
      min-width: 2.2rem;
      min-height: 2.2rem;
      padding: 0.2rem 0.6rem;
    }
    .legend {
      position: absolute;
      left: 0.75rem;
      bottom: 0.5rem;
      display: flex;
      flex-wrap: wrap;
      gap: 0.9rem;
      margin: 0;
      color: var(--muted);
      font-size: 0.75rem;
    }
    .legend span {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
    }
    .legend i {
      display: inline-block;
      width: 0.7rem;
      height: 0.7rem;
      border-radius: 50%;
    }
    .legend .star {
      background: var(--accent);
    }
    .legend .dot {
      border: 1.5px solid var(--muted);
    }
    .legend .ring {
      border: 1.5px dashed var(--accent);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConstellationView {
  protected readonly tr = translate;

  readonly projects = input<readonly BoardSummary[]>([]);
  readonly golems = input<readonly Golem[]>([]);
  readonly selected = input<string | null>(null);
  readonly projectPicked = output<string>();
  readonly golemPicked = output<string>();

  private readonly surface = viewChild<ElementRef<SVGSVGElement>>('surface');

  protected readonly graph = computed(() =>
    constellation(
      this.projects().map((board) => ({
        id: board.id,
        name: board.name,
        color: projectColor(board),
        active: activeCardCount(board.counts),
        golemIds: board.golemIds,
      })),
      this.golems(),
    ),
  );
  private readonly fitted = computed(() => fitView(this.graph().nodes));
  private readonly view = signal<ViewBox>({ x: -200, y: -150, width: 400, height: 300 });
  protected readonly viewBox = computed(() => {
    const { x, y, width, height } = this.view();
    return `${x} ${y} ${width} ${height}`;
  });

  private pointer: { id: number; x: number; y: number; moved: number } | null = null;
  private dragged = false;

  constructor() {
    let shown = '';
    effect(() => {
      const fitted = this.fitted();
      const key = this.graph()
        .nodes.map((node) => node.id)
        .join(',');
      untracked(() => {
        if (key !== shown) {
          shown = key;
          this.view.set(fitted);
        }
      });
    });
  }

  protected describe(node: ConstellationNode): string {
    if (node.kind === 'project') {
      return translate(
        'Project {0}: {1} active cards, {2} agents',
        node.label,
        node.active,
        node.degree,
      );
    }
    return node.bridge
      ? translate('Agent {0}, shared by {1} projects: open its chat', node.label, node.degree)
      : translate('Agent {0}: open its chat', node.label);
  }

  protected initial(label: string): string {
    return Array.from(label.trim())[0]?.toUpperCase() ?? '?';
  }

  protected spark(r: number): string {
    const k = r * 0.28;
    return `M0 ${-r} L${k} ${-k} L${r} 0 L${k} ${k} L0 ${r} L${-k} ${k} L${-r} 0 L${-k} ${-k} Z`;
  }

  protected pick(node: ConstellationNode): void {
    if (this.dragged) {
      this.dragged = false;
      return;
    }
    if (node.kind === 'project') {
      this.projectPicked.emit(node.id);
    } else {
      this.golemPicked.emit(node.id);
    }
  }

  protected press(event: PointerEvent): void {
    this.dragged = false;
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
  }

  protected drag(event: PointerEvent): void {
    const pointer = this.pointer;
    if (pointer === null || pointer.id !== event.pointerId) {
      return;
    }
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer.moved += Math.abs(dx) + Math.abs(dy);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (pointer.moved > dragSlop) {
      this.dragged = true;
      this.view.set(panView(this.view(), dx, dy, this.pixelWidth()));
    }
  }

  protected release(event: PointerEvent): void {
    if (this.pointer?.id === event.pointerId) {
      this.pointer = null;
    }
  }

  protected wheel(event: WheelEvent): void {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.0015);
    this.view.set(zoomView(this.view(), factor, this.pointAt(event), this.fitted()));
  }

  protected zoomBy(factor: number): void {
    const view = this.view();
    const middle = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
    this.view.set(zoomView(view, factor, middle, this.fitted()));
  }

  protected reset(): void {
    this.view.set(this.fitted());
  }

  private pixelWidth(): number {
    const element = this.surface()?.nativeElement;
    const rect = element?.getBoundingClientRect();
    if (rect === undefined || rect.width === 0) {
      return this.view().width;
    }
    const view = this.view();
    return Math.min(rect.width, (rect.height * view.width) / view.height);
  }

  private pointAt(event: MouseEvent): { x: number; y: number } {
    const element = this.surface()?.nativeElement;
    const matrix = element?.getScreenCTM?.();
    if (element !== undefined && matrix != null && typeof DOMPoint !== 'undefined') {
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      return { x: point.x, y: point.y };
    }
    const view = this.view();
    return { x: view.x + view.width / 2, y: view.y + view.height / 2 };
  }
}
