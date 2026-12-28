import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { Bot } from '@fauve/shared';
import type { Subscription } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { LoadMessagesUseCase } from '@/modules/bots/application/use-cases/load-messages.use-case';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import { followSteps, lastWork, latelyBusy, type Step } from '@/modules/bots/core/rules/work-trail';

/** What a golem was last asked, and what it answered. */
export type Told = {
  readonly state: 'reading' | 'read' | 'failed';
  readonly asked: ChatMessage | null;
  readonly answer: ChatMessage | null;
};

/** The work behind the companion, followed while the app is open. */
@Injectable()
export class WorkFacade {
  private readonly bots = inject(BotsFacade);
  private readonly companion = inject(CompanionFacade);
  private readonly messages = inject(LoadMessagesUseCase);
  private readonly readings = new Map<string, Subscription>();
  private readonly stepsState = signal<ReadonlyMap<string, readonly Step[]>>(new Map());
  private readonly toldState = signal<ReadonlyMap<string, Told>>(new Map());

  /** The steps of each job that were seen here. The server only tells the last one. */
  readonly steps = this.stepsState.asReadonly();
  readonly lately = computed<readonly Bot[]>(() =>
    latelyBusy(
      this.bots.bots().filter((bot) => bot.id !== this.companion.id()),
      new Set(this.companion.jobs().map((job) => job.botId)),
      Date.now(),
    ),
  );

  constructor() {
    // What one server said is not shown under another, nor after a new pairing.
    const session = computed(
      () => `${this.companion.server()} ${this.bots.connectionStatus() === null}`,
    );
    effect(() => {
      session();
      untracked(() => this.forget());
    });
    effect(() => {
      const jobs = this.companion.jobs();
      untracked(() => this.stepsState.update((all) => followSteps(all, jobs, Date.now())));
    });
  }

  /** What `lastWork` finds in the chat of a golem, once `read` has asked for it. */
  toldBy(botId: string, sessionId?: string | null): Told | null {
    return this.toldState().get(toldKey(botId, sessionId)) ?? null;
  }

  read(botId: string, sessionId?: string | null): void {
    const key = toldKey(botId, sessionId);
    const before = this.toldState().get(key);
    // Something newer was said while the last answer was on its way.
    this.readings.get(key)?.unsubscribe();
    const keep = (told: Told): void =>
      this.toldState.update((all) => new Map([...all, [key, told]]));
    const known = { asked: before?.asked ?? null, answer: before?.answer ?? null };
    keep({ state: 'reading', ...known });
    this.readings.set(
      key,
      this.messages.execute(botId).subscribe({
        next: (messages) => keep({ state: 'read', ...lastWork(messages, sessionId) }),
        error: () => keep({ state: 'failed', ...known }),
      }),
    );
  }

  private forget(): void {
    this.readings.forEach((reading) => reading.unsubscribe());
    this.readings.clear();
    this.toldState.set(new Map());
    this.stepsState.set(new Map());
  }
}

function toldKey(botId: string, sessionId?: string | null): string {
  return sessionId === undefined ? botId : `${botId} ${sessionId ?? 'chat'}`;
}
