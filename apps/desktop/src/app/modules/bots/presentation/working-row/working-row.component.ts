import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import type { BotAppearance } from '@fauve/shared';
import { workingStatusText } from '@/modules/bots/core/rules/working-status';
import { WorkActor } from './work-actor.component';
import { workAction, type WorkPose, type WorkSource } from '../../core/rules/work-activity';

@Component({
  selector: 'fauve-working-row',
  imports: [WorkActor],
  templateUrl: './working-row.component.html',
  styleUrl: './working-row.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkingRow {
  protected readonly tr = translate;

  readonly activityVisible = signal(true);
  readonly toggleLabel = computed(() => {
    const action = this.activityVisible() ? translate('Hide activity') : translate('Show activity');
    const author = this.author();
    return author ? `${action} for ${author}` : action;
  });
  readonly source = input<WorkSource | undefined>();
  readonly preview = input<string>();
  readonly compact = input(false);
  readonly stopping = input(false);
  readonly startedAt = input.required<number>();
  readonly author = input<string>();
  private readonly tick = toSignal(interval(1000));
  readonly seconds = computed(() => {
    this.tick();
    return Math.max(0, Math.floor((Date.now() - this.startedAt()) / 1000)) || 0;
  });
  readonly status = input<string | null>(null);
  readonly label = input<string | null>(null);
  readonly botId = input.required<string>();
  readonly appearance = input<BotAppearance | null>(null);
  readonly shownStatus = computed(() => {
    if (this.stopping()) return translate('Stopping…');
    const status = this.status();
    return status === null
      ? translate('Reading your message')
      : workingStatusText(status, this.label());
  });
  readonly activityText = computed(() => {
    const author = this.author();
    return author ? `${author} · ${this.shownStatus()}` : this.shownStatus();
  });
  readonly pose = computed<WorkPose>(() => {
    if (this.stopping()) return 'interrupted';
    if (this.seconds() >= 60 && this.seconds() < 62) return 'tired';
    return workAction(this.status(), this.source(), this.label());
  });
  readonly history = linkedSignal<string, readonly string[]>({
    source: this.shownStatus,
    computation: (text, previous) => [text, ...(previous?.value ?? []).slice(0, 23)],
  });
}
