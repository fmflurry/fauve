import { translate } from '@/core/i18n';
import { ClientShortcuts } from '@/core/client-shortcuts';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { PlaceStage } from '@/modules/bots/core/rules/places';
import {
  SidebarState,
  boardChatMin,
  isSidebarShortcut,
  panelWidthMin,
  sidebarWidthMax,
  sidebarWidthMin,
} from '@/modules/bots/core/rules/sidebar-state';

const railWidth = 44;
export const sidePanelRail = `${railWidth / 16}rem`;
const chatWidthMin = 320;
const keyStep = 16;

@Directive({
  selector: '[fauveSidePanelGrid]',
  host: {
    '[style.grid-template-columns]': 'columns()',
    '[style.padding-left]': 'railed() ? rail : null',
  },
})
export class SidePanelGrid {
  private readonly sidebar = inject(SidebarState);
  /** Beside the companion, a page has the companion where its side panel would be. */
  private readonly staged = inject(PlaceStage, { optional: true }) !== null;
  readonly sidePanelTrailing = input(false);
  readonly boardChat = input(false);
  readonly listMax = computed(() => {
    if (this.boardChat())
      return Math.max(boardChatMin, Math.floor(this.sidebar.viewportWidth() / 2));
    if (!this.sidePanelTrailing()) {
      return sidebarWidthMax;
    }
    const available = this.sidebar.viewportWidth() - panelWidthMin - chatWidthMin;
    return Math.max(sidebarWidthMin, Math.min(sidebarWidthMax, available));
  });
  readonly listWidth = computed(() =>
    Math.min(
      this.boardChat() ? this.sidebar.boardChatWidth() : this.sidebar.width(),
      this.listMax(),
    ),
  );
  readonly panelMax = computed(() => {
    const left = this.sidebar.open() ? this.listWidth() : railWidth;
    return Math.max(panelWidthMin, this.sidebar.viewportWidth() - left - chatWidthMin);
  });
  readonly panelWidth = computed(() => Math.min(this.sidebar.panelWidth(), this.panelMax()));
  readonly sidePanelOff = input(false);
  protected readonly rail = sidePanelRail;
  protected readonly railed = computed(
    () => !this.staged && !this.sidePanelOff() && !this.sidebar.phone() && !this.sidebar.open(),
  );
  protected readonly columns = computed(() => {
    if (this.boardChat()) return `${this.listWidth()}px minmax(0, 1fr)`;
    if (this.staged || this.sidePanelOff() || this.sidebar.phone()) {
      return null;
    }
    return (
      (this.sidebar.open() ? `${this.listWidth()}px ` : '') +
      'minmax(0, 1fr)' +
      (this.sidePanelTrailing() ? ` ${this.panelWidth()}px` : '')
    );
  });
}

@Component({
  selector: 'fauve-side-panel-resize',
  template: '',
  host: {
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    '[attr.aria-label]': 'resizeLabel()',
    '[class.trailing]': 'trailing()',
    '[attr.aria-valuemin]': 'min()',
    '[attr.aria-valuemax]': 'max()',
    '[attr.aria-valuenow]': 'width()',
    title: 'Drag to resize, double-click to reset',
    '(pointerdown)': 'start($event)',
    '(dblclick)': 'reset()',
    '(keydown)': 'onKey($event)',
  },
  styles: `
    :host {
      position: absolute;
      top: 0;
      right: 0;
      z-index: 2;
      width: 0.45rem;
      height: 100%;
      cursor: col-resize;
      touch-action: none;
      outline: none;
    }

    :host(.board-resize) {
      grid-area: pane;
      right: auto;
      left: -1.4rem;
      width: 1.4rem;
      display: grid;
      place-items: center;
    }

    :host(.board-resize)::after {
      content: '';
      width: 0.25rem;
      height: 3rem;
      border-radius: 1rem;
      background: var(--muted);
      opacity: 0.5;
    }

    :host(.board-resize):is(:hover, :focus-visible, :active)::after {
      background: var(--accent);
      opacity: 1;
    }

    :host(.trailing) {
      grid-column: -2 / -1;
      right: auto;
      left: 0;
      transform: scaleX(-1);
    }

    :host(:hover),
    :host(:focus-visible) {
      background: linear-gradient(
        to right,
        transparent calc(100% - 2px),
        var(--accent) calc(100% - 2px)
      );
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SidePanelResize {
  private readonly grid = inject(SidePanelGrid);
  private readonly sidebar = inject(SidebarState);
  readonly label = input<string>();
  protected readonly resizeLabel = computed(() => this.label() ?? translate('Resize side panel'));
  readonly trailing = input(false);
  protected readonly min = computed(() =>
    this.trailing() ? panelWidthMin : this.grid.boardChat() ? boardChatMin : sidebarWidthMin,
  );
  protected readonly max = computed(() =>
    this.trailing() ? this.grid.panelMax() : this.grid.listMax(),
  );
  protected readonly width = computed(() =>
    this.trailing() ? this.grid.panelWidth() : this.grid.listWidth(),
  );

  protected reset(): void {
    if (this.trailing()) {
      this.sidebar.resetPanelWidth();
    } else if (this.grid.boardChat()) {
      this.sidebar.setBoardChatWidth(null);
    } else {
      this.sidebar.resetWidth();
    }
  }

  private setWidth(value: number): void {
    const width = Math.min(this.max(), value);
    if (this.trailing()) {
      this.sidebar.setPanelWidth(width);
    } else if (this.grid.boardChat()) {
      this.sidebar.setBoardChatWidth(width);
    } else {
      this.sidebar.setWidth(width);
    }
  }

  private offset(delta: number): number {
    return this.trailing() ? -delta : delta;
  }

  start(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    const handle = event.currentTarget;
    if (!(handle instanceof HTMLElement)) {
      return;
    }
    event.preventDefault();
    handle.setPointerCapture?.(event.pointerId);
    const startX = event.clientX;
    const startWidth = this.width();
    const move = (ev: PointerEvent): void => {
      this.setWidth(startWidth + this.offset(ev.clientX - startX));
    };
    const stop = (): void => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  onKey(event: KeyboardEvent): void {
    const step = event.key === 'ArrowLeft' ? -keyStep : event.key === 'ArrowRight' ? keyStep : null;
    if (step !== null) {
      event.preventDefault();
      this.setWidth(this.width() + this.offset(step));
    } else if (event.key === 'Home') {
      event.preventDefault();
      this.setWidth(this.min());
    } else if (event.key === 'End') {
      event.preventDefault();
      this.setWidth(this.max());
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.reset();
    }
  }
}

@Component({
  selector: 'fauve-side-panel-toggle',
  template: `
    <button
      #button
      type="button"
      class="toggle"
      [attr.aria-label]="
        tr('{0}{1}', sidebar.open() ? tr('Hide ') : tr('Show '), label() ?? tr('side panel'))
      "
      [attr.aria-pressed]="sidebar.open()"
      [attr.aria-expanded]="sidebar.open()"
      [attr.aria-controls]="sidebar.open() ? controls() : null"
      [attr.title]="
        tr(
          '{0}{1} ({2})',
          sidebar.open() ? tr('Hide ') : tr('Show '),
          label() ?? tr('side panel'),
          shortcut()
        )
      "
      (click)="sidebar.toggle()"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect
          x="3.5"
          y="5"
          width="17"
          height="14"
          rx="3"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
        />
        <path d="M9 5v14" stroke="currentColor" stroke-width="1.8" />
      </svg>
    </button>
  `,
  host: {
    '[class.railed]': '!sidebar.open()',
  },
  styles: `
    :host {
      position: absolute;
      left: 0;
      bottom: 0;
      z-index: 3;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      width: ${sidePanelRail};
      padding-bottom: 0.6rem;
      pointer-events: none;
    }

    :host(.railed) {
      top: 0;
      border-right: 1px solid var(--line);
      background: var(--bg-sidebar);
    }

    .toggle {
      display: inline-grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      padding: 0;
      border: 0;
      border-radius: 0.7rem 0.6rem 0.68rem 0.62rem;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      pointer-events: auto;
    }

    .toggle:hover,
    .toggle:focus-visible {
      background: var(--stone-hover);
      color: var(--text);
    }

    svg {
      width: 1.15rem;
      height: 1.15rem;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SidePanelToggle {
  protected readonly tr = translate;

  protected readonly sidebar = inject(SidebarState);
  readonly controls = input.required<string>();
  readonly label = input<string>();
  private readonly keys = inject(ClientShortcuts);
  protected readonly shortcut = computed(() => this.keys.label('sidebar'));
  private readonly button = viewChild.required<ElementRef<HTMLButtonElement>>('button');

  constructor() {
    const onKey = (event: KeyboardEvent): void => this.onKey(event);
    document.addEventListener('keydown', onKey);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('keydown', onKey));
  }

  onKey(event: KeyboardEvent): void {
    if (this.sidebar.phone() || !isSidebarShortcut(event, this.keys.matches('sidebar', event))) {
      return;
    }
    event.preventDefault();
    if (document.getElementById(this.controls())?.contains(document.activeElement)) {
      this.button().nativeElement.focus();
    }
    this.sidebar.toggle();
  }
}
