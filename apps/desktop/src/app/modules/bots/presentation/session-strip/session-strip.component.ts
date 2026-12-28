import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  sessionStateLabel,
  sessionTitleMaxLength,
  type GolemSession,
  type RouteTarget,
} from '@fauve/shared';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { rowTime } from '@/modules/bots/core/rules/row-time';

@Component({
  selector: 'fauve-session-strip',
  templateUrl: './session-strip.component.html',
  styleUrl: './session-strip.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionStrip {
  protected readonly tr = translate;

  protected readonly sessions = inject(SessionsFacade);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly titleMaxLength = sessionTitleMaxLength;
  protected readonly stateLabel = sessionStateLabel;
  protected readonly opened = signal<string | 'history' | null>(null);
  protected readonly renaming = signal<string | null>(null);
  protected readonly draftTitle = signal('');
  protected readonly query = signal('');
  protected readonly visible = computed(
    () => this.sessions.open().length > 0 || this.sessions.closed().length > 0,
  );
  protected readonly detail = computed<GolemSession | null>(() => {
    const id = this.opened();
    return id === null || id === 'history'
      ? null
      : (this.sessions.open().find((session) => session.id === id) ?? null);
  });
  protected readonly history = computed(() => this.sessions.found() ?? this.sessions.closed());
  protected readonly filtered = this.sessions.filtered;
  protected readonly summary = computed(() => {
    const target = this.sessions.target();
    if (target === 'new') {
      return translate('New session');
    }
    if (target !== null) {
      const title = this.sessions.open().find((session) => session.id === target)?.title;
      if (title !== undefined) {
        return translate('Session: {0}', title);
      }
    }
    const count = this.sessions.open().length;
    return translate('Auto · {0} {1}', count, count === 1 ? 'session' : 'sessions');
  });

  constructor() {
    effect(() => {
      const id = this.opened();
      if (
        id !== null &&
        id !== 'history' &&
        !this.sessions.open().some((session) => session.id === id)
      ) {
        this.opened.set(null);
      }
    });
  }

  protected aim(to: RouteTarget | null): void {
    this.sessions.setTarget(this.sessions.target() === to ? null : to);
  }

  protected toggle(id: string | 'history'): void {
    this.renaming.set(null);
    this.opened.update((open) => (open === id ? null : id));
    if (id === 'history') {
      this.query.set('');
      this.sessions.search('');
    }
  }

  protected startRename(session: GolemSession): void {
    this.draftTitle.set(session.title);
    this.renaming.set(session.id);
    this.focusAfterRender('#session-title');
  }

  protected cancelRename(): void {
    this.renaming.set(null);
    this.focusAfterRender('.chip-more[aria-expanded="true"]');
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }

  protected saveRename(event: Event, session: GolemSession): void {
    event.preventDefault();
    const title = this.draftTitle().trim();
    if (title.length > 0 && title !== session.title) {
      this.sessions.rename(session.id, title);
    }
    this.cancelRename();
  }

  protected close(session: GolemSession): void {
    this.sessions.close(session.id);
    this.opened.set(null);
    this.focusAfterRender('.chip[aria-pressed]');
  }

  protected search(event: Event): void {
    event.preventDefault();
    this.sessions.search(this.query());
  }

  protected typed(event: Event): string {
    return event.target instanceof HTMLInputElement ? event.target.value : '';
  }

  protected closedAgo(session: GolemSession): string {
    return session.closedAt === null ? '' : rowTime(session.closedAt, new Date());
  }
}
