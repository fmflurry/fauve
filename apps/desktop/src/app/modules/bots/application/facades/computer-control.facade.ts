import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { ComputerControl } from '@fauve/shared';
import { ComputerControlStore } from '@/modules/bots/application/store/computer-control.store';
import { ComputerControlUseCase } from '@/modules/bots/application/use-cases/computer-control.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

export type MachineControlBanner = {
  readonly botId: string;
  readonly computerName: string | null;
  readonly stopped: boolean;
  readonly stop: string | null;
};

@Injectable()
export class ComputerControlFacade {
  readonly store = inject(ComputerControlStore);
  private readonly useCase = inject(ComputerControlUseCase);
  private readonly stops = signal<Readonly<Record<string, string>>>({});
  private readonly controls = computed(() => this.store.get('CONTROLS')().data);

  control(botId: string): ComputerControl | null {
    return this.controls()?.entities[botId] ?? null;
  }

  banners(botIds: readonly string[]): MachineControlBanner[] {
    return botIds.flatMap((botId) => {
      const control = this.control(botId);
      return control !== null && (control.active || control.stopped)
        ? [
            {
              botId,
              computerName: control.computer?.name ?? null,
              stopped: control.stopped,
              stop: this.stops()[botId] ?? null,
            },
          ]
        : [];
    });
  }

  @Untracked()
  load(botId: string): void {
    this.useCase.read(botId).subscribe({
      next: (control) => {
        if (this.control(botId) === null) {
          this.apply(botId, control);
        }
      },
      error: () => undefined,
    });
  }

  @Untracked()
  apply(botId: string, control: ComputerControl): void {
    this.store.updateKeyedOne('CONTROLS', botId, control);
  }

  @Untracked()
  stop(botId: string): void {
    if (this.stops()[botId] === 'stopping') {
      return;
    }
    this.mark(botId, 'stopping');
    this.useCase.stop(botId).subscribe({
      next: (control) => {
        this.mark(botId, null);
        this.apply(botId, control);
      },
      error: (error: unknown) =>
        this.mark(
          botId,
          error instanceof Error ? error.message : translate('Could not stop machine control'),
        ),
    });
  }

  private mark(botId: string, state: string | null): void {
    this.stops.update(({ [botId]: _, ...rest }) =>
      state === null ? rest : { ...rest, [botId]: state },
    );
  }
}
