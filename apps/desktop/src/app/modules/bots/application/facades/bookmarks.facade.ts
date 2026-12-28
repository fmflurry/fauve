import { translate } from '@/core/i18n';
import {
  DOCUMENT,
  DestroyRef,
  Injectable,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  searchQueryMaxLength,
  type BookmarkChange,
  type ChatMessage,
  type MessageBookmark,
} from '@fauve/shared';
import { debounceTime, filter, fromEvent, timeout } from 'rxjs';
import { ChannelChanges } from '../services/channel-changes';
import { PlaceRoute } from '../services/place-route';
import { InsightUseCase } from '../use-cases/insight.use-case';
import { MessageTarget } from '../../core/rules/message-target';
import { BotsFacade } from './bots.facade';
import { CompanionFacade } from './companion.facade';
import { SearchFacade } from './search.facade';

@Injectable()
export class BookmarksFacade {
  private readonly companion = inject(CompanionFacade);
  private readonly bots = inject(BotsFacade);
  private readonly api = inject(InsightUseCase);
  private readonly target = inject(MessageTarget);
  private readonly places = inject(PlaceRoute);
  private readonly injector = inject(Injector);
  private readonly destroy = inject(DestroyRef);
  private readonly data = signal<MessageBookmark[]>([]);
  private readonly pending = signal<'read' | 'write' | null>(null);
  private ticket = 0;
  readonly search = inject(SearchFacade, { optional: true });
  readonly loading = computed(
    () => this.pending() === 'read' || this.bots.historyStatus() === 'loading',
  );
  readonly dialog = signal<'list' | ChatMessage | null>(null);
  readonly saving = computed(() => this.pending() === 'write');
  readonly error = signal('');
  readonly byId = computed(() => new Map(this.data().map((mark) => [mark.messageId, mark])));
  readonly hasSaved = computed(() => {
    const marks = this.byId();
    return marks.size > 0 && this.bots.messages().some((message) => marks.get(message.id)?.savedAt);
  });
  private readonly originals = computed(() => {
    const marks = this.byId();
    if (!marks.size) return new Map<string, ChatMessage>();
    return new Map(
      this.bots
        .messages()
        .filter((m) => marks.has(m.id))
        .map((m) => [m.id, m]),
    );
  });
  readonly threadSources = computed(() => {
    const messages = this.originals();
    const sources = new Map<string, ChatMessage>();
    for (const mark of this.data()) {
      const message = messages.get(mark.messageId);
      if (message && mark.thread) sources.set(mark.thread.id, message);
    }
    return sources;
  });
  readonly saved = computed(() => {
    const messages = this.originals();
    return this.data().flatMap((mark) => {
      const message = messages.get(mark.messageId);
      return mark.savedAt && message ? [{ message, thread: mark.thread }] : [];
    });
  });

  constructor() {
    effect(() => {
      this.companion.server();
      this.companion.id();
      untracked(() => {
        this.ticket++;
        this.dialog.set(null);
        this.data.set([]);
        this.pending.set(null);
        this.error.set('');
        this.load();
      });
    });
    const document = inject(DOCUMENT);
    fromEvent(document, 'visibilitychange')
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        if (!document.hidden) this.load();
      });
    inject(ChannelChanges)
      .changes.pipe(
        filter((id) => id === null || this.data().some((row) => row.thread?.id === id)),
        debounceTime(250),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.load());
  }

  load(change?: BookmarkChange) {
    const botId = this.companion.id();
    if (!botId || this.saving()) return;
    const ticket = ++this.ticket;
    this.pending.set(change ? 'write' : 'read');
    this.api
      .bookmarks(botId, change)
      .pipe(timeout(15000), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (rows) => {
          if (ticket !== this.ticket) return;
          this.data.set(rows);
          this.pending.set(null);
          this.error.set('');
        },
        error: () => {
          if (ticket !== this.ticket) return;
          this.pending.set(null);
          this.error.set(
            change
              ? translate('Couldn’t save. Refresh and check your changes.')
              : translate('Could not load saved messages.'),
          );
          if (change) this.dialog.set('list');
        },
      });
  }

  open() {
    this.dialog.set('list');
    this.load();
  }

  toggle(messageId: string) {
    this.load({ messageId, saved: !this.byId().get(messageId)?.savedAt });
  }

  thread(message: ChatMessage) {
    const linked = this.byId().get(message.id)?.thread;
    if (linked) this.visit(linked.id);
    else this.dialog.set(message);
  }

  // Let the sheet release its history entry before opening the chat or navigating.
  private closeThen(action: () => void) {
    this.dialog.set(null);
    const server = this.companion.server();
    const id = this.companion.id();
    afterNextRender(
      () => {
        if (server === this.companion.server() && id === this.companion.id()) action();
      },
      { injector: this.injector },
    );
  }

  visit(id: string) {
    this.closeThen(() => this.places.show({ kind: 'threads', id }));
  }

  searchAll(query: string) {
    this.closeThen(() => this.search?.show(query.trim().slice(0, searchQueryMaxLength)));
  }

  jump(message: ChatMessage) {
    this.closeThen(() =>
      this.target.want({ kind: 'chat', placeId: message.botId, id: message.id }),
    );
  }
}
