import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  linkedSignal,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe, DecimalPipe } from '@angular/common';
import {
  autonomyEdit,
  type AutonomyView,
  type AutonomyEdit,
  type RoutineView,
} from '@fauve/shared';
import { LoadBotContextUseCase } from '@/modules/bots/application/use-cases/load-bot-context.use-case';

@Component({
  selector: 'fauve-autonomy-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './autonomy-panel.component.html',
  styleUrl: './autonomy-panel.component.css',
  imports: [DatePipe, DecimalPipe],
})
export class AutonomyPanel {
  protected readonly tr = translate;

  private readonly context = inject(LoadBotContextUseCase, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  readonly botId = input.required<string>();
  readonly refresh = output<void>();
  readonly routines = input.required<readonly RoutineView[]>();
  readonly opened = linkedSignal(() => {
    this.botId();
    return false;
  });
  readonly data = linkedSignal<AutonomyView | null>(() => {
    this.botId();
    return null;
  });
  readonly message = signal('');
  readonly busy = signal(false);
  readonly items = computed(() =>
    this.routines().flatMap((routine) => {
      const state = this.data()?.routines.find((item) => item.id === routine.id);
      if (!state) return [];
      const results = new Map(state.results.map((row) => [row.id, row]));
      const reports = routine.runs.flatMap((run) => {
        const result = results.get(run.id);
        return result ? [{ run, result }] : [];
      });
      return [{ routine, state, reports }];
    }),
  );
  readonly ratings = ['useful', 'correction'] as const;
  private request = 0;

  toggle() {
    this.opened.update((value) => !value);
    if (this.opened()) this.load();
  }

  load(edit?: AutonomyEdit) {
    const id = this.botId();
    const request = ++this.request;
    this.message.set('');
    const response = this.context?.autonomy(id, edit);
    if (!response) {
      this.message.set(translate('Autonomy is unavailable on this gateway.'));
      return;
    }
    this.busy.set(true);
    response.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (view) => {
        if (this.request !== request || this.botId() !== id) return;
        this.data.set(view);
        this.busy.set(false);
        this.message.set(
          edit?.kind === 'resume'
            ? translate('Queued for the next scheduler tick.')
            : edit
              ? translate('Saved.')
              : '',
        );
      },
      error: () => {
        if (this.request !== request || this.botId() !== id) return;
        this.busy.set(false);
        this.message.set(translate('Could not update autonomy. Check owner access and refresh.'));
      },
    });
  }

  save(event: Event, routineId?: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const dailyTokens = Number(form.get('daily'));
    const objective = String(form.get('objective') ?? '').trim();
    const change = autonomyEdit.safeParse(
      routineId
        ? {
            kind: 'routine',
            routineId,
            policy: {
              dailyTokens,
              ...(form.get('check') === 'chat'
                ? { check: 'new-messages' }
                : form.get('check') === 'script'
                  ? { check: { script: String(form.get('script') ?? '').trim() } }
                  : {}),
              goal: objective
                ? {
                    objective,
                    metric: form.get('metric'),
                    comparison: form.get('comparison'),
                    target: form.get('target') ? Number(form.get('target')) : null,
                    adaptive: form.has('adaptive'),
                  }
                : null,
            },
          }
        : {
            kind: 'golem',
            policy: {
              dailyTokens,
              nightlyReview: form.has('review'),
              deferredSkills: form.getAll('skill'),
            },
          },
    );
    if (change.success) this.load(change.data);
    else this.message.set(translate('Check the limits, metric, target and check script name.'));
  }
}
