import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import type { CompanionResult } from '@fauve/shared';
import { Preferences } from '@/core/preferences';
import { RoutineResultsFacade } from '@/modules/bots/application/facades/routine-results.facade';
import { attachmentAudioType } from '@/modules/bots/core/rules/attachment-audio';
import { shortWhen } from '@/modules/bots/core/rules/short-when';
import { SheetDialog } from '@/modules/bots/presentation/sheet-dialog/sheet-dialog.component';
import { RoutineGesture } from './routine-gesture.directive';
import { routinePreview } from './routine-preview';
import { RoutineCard } from './routine-card.component';

@Component({
  selector: 'fauve-companion-results',
  providers: [RoutineResultsFacade],
  imports: [RoutineCard, RoutineGesture, SheetDialog],
  templateUrl: './companion-results.component.html',
  styleUrl: './companion-results.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanionResults {
  protected readonly tr = translate;

  protected readonly inbox = inject(RoutineResultsFacade);
  readonly reply = output<CompanionResult>();
  readonly results = computed(() => [...this.inbox.results(), ...this.inbox.read()]);
  protected readonly folded = inject(Preferences).foldedRoutines;
  readonly available = computed(() => this.inbox.read().length > 0);
  readonly visibleCount = computed(() => (this.folded() ? 0 : this.inbox.results().length));
  protected readonly archived = computed(() =>
    this.inbox.read().find((item) => item.id === this.historyId()),
  );
  protected readonly historyId = signal<string | null>(null);
  protected readonly expanded = signal<string | null>(null);
  readonly reading = computed(() => !this.folded() && this.expanded() === this.current()?.id);
  protected readonly rows = computed(() =>
    (this.browse() === 'read' ? this.inbox.read() : this.inbox.results()).map((item) => ({
      ...item,
      when: shortWhen(item.finishedAt),
      hasAudio: this.hasAudio(item),
      preview: routinePreview(item.output),
    })),
  );
  protected readonly browse = signal<'new' | 'read' | null>(null);
  protected readonly selection = linkedSignal<string[], string[] | null>({
    source: () => this.rows().map((item) => item.id),
    computation: (ids, previous) => {
      const selected = previous?.value;
      if (!selected || !ids.length) return null;
      const kept = selected.filter((id) => ids.includes(id));
      return selected.length && !kept.length ? null : kept;
    },
  });
  protected readonly listFailed = computed(() => {
    const failed = this.inbox.failed();
    return failed && typeof failed !== 'string' && failed.read === (this.browse() === 'new');
  });

  open(): void {
    this.folder('read');
  }

  protected folder(tab: 'read' | 'new' | null): void {
    this.selection.set(null);
    this.inbox.clearFailure();
    this.browse.set(tab);
  }

  protected mark(ids = this.selection() ?? this.rows().map((item) => item.id)): void {
    this.inbox.setRead(ids, this.browse() === 'new');
  }

  private readonly chosen = signal<{ id: string; day: string } | null>(null);
  protected readonly current = computed(() => {
    const archived = this.archived();
    if (archived) return archived;
    const results = this.inbox.results();
    const today = new Date().toDateString();
    const chosen = this.chosen();
    const selected = chosen?.day === today ? chosen.id : null;
    return (
      results.find((item) => item.id === selected) ??
      results.find(
        (item) => new Date(item.finishedAt).toDateString() === today && this.hasAudio(item),
      ) ??
      results[0]
    );
  });

  private hasAudio(item: CompanionResult): boolean {
    return item.attachments.some((file) => attachmentAudioType(file) !== null);
  }

  protected choose(item: CompanionResult): void {
    const ids = this.selection();
    if (ids) {
      this.selection.set(
        ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id],
      );
      return;
    }
    const read = this.browse() === 'read';
    this.historyId.set(read ? item.id : null);
    if (!read) this.chosen.set({ id: item.id, day: new Date().toDateString() });
    this.folded.set(false);
    this.expanded.set(item.id);
    this.folder(null);
  }
}
