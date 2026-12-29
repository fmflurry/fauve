import { translate } from '@/core/i18n';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  mascotAppearance,
  splitInterfaces,
  type Approval,
  type Bot,
  type BotAppearance,
} from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { WorkFacade } from '@/modules/bots/application/facades/work.facade';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import { readableGlow, type Job } from '@/modules/bots/core/rules/companion';
import { forBoard } from '../../core/rules/places';
import { shortWhen } from '@/modules/bots/core/rules/short-when';
import { sinceWords } from '@/modules/bots/core/rules/work-trail';
import { ApprovalCard } from '@/modules/bots/presentation/approval-card/approval-card.component';
import {
  botLetter,
  letterPeek,
  senderPreview,
} from '@/modules/bots/presentation/chat-page/bot-letter';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { GolemPortrait } from '@/modules/bots/presentation/golem-portrait/golem-portrait.component';
import { handleRichClick } from '@/modules/bots/presentation/rich-click';

const tickMs = 20_000;

type Chosen = { readonly card: string; readonly botId: string };
type Read = {
  readonly botId: string;
  /** Undefined below, where the last work of the golem counts, in whichever session it was. */
  readonly sessionId: string | null | undefined;
  readonly at: string | null;
};

/** The work behind the companion, beside it: what goes on, step by step, and what came back. */
@Component({
  selector: 'fauve-companion-work',
  imports: [ApprovalCard, GolemPortrait, MarkdownPipe, NgTemplateOutlet],
  templateUrl: './companion-work.component.html',
  styleUrls: ['./companion-work.component.css', './companion-work.more.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanionWork {
  protected readonly tr = translate;

  protected readonly companion = inject(CompanionFacade);
  protected readonly work = inject(WorkFacade);
  private readonly bots = inject(BotsFacade);
  /** A golem to show first, with a job in hand or without. */
  readonly golem = input<string | null>(null);
  readonly boardId = input<string>();
  protected readonly jobs = computed(() => forBoard(this.companion.jobs(), this.boardId()));
  readonly closed = output<void>();
  readonly talk = output<void>();
  readonly ask = output<string>();

  private readonly chosen = linkedSignal<Chosen | null>(() => {
    const botId = this.golem();
    return botId === null ? null : { card: botId, botId };
  });
  /** The card that is open. When its job ends, it is the one of the golem below, with the answer. */
  protected readonly open = computed(() => {
    const chosen = this.chosen();
    if (chosen === null) return null;
    const jobs = this.jobs();
    if (jobs.some((job) => job.id === chosen.card)) return chosen.card;
    return jobs.find((job) => job.botId === chosen.botId)?.id ?? chosen.botId;
  });
  protected readonly name = computed(() => this.companion.golem()?.name ?? translate('your agent'));
  protected readonly lately = computed<readonly Bot[]>(() => {
    // The global recent list has no board information.
    if (this.boardId()) return [];
    const lately = this.work.lately();
    const golem = this.golem();
    const busy = this.jobs().some((job) => job.botId === golem);
    const asked = this.bots.bots().find((bot) => bot.id === golem);
    return asked === undefined || busy || lately.some((bot) => bot.id === golem)
      ? lately
      : [asked, ...lately];
  });
  /** The work of the open card, and when its golem last said something. */
  private readonly read = computed<Read | null>(
    () => {
      const open = this.open();
      const job = this.jobs().find((one) => one.id === open);
      const bot = this.bots.bots().find((one) => one.id === (job?.botId ?? open));
      return bot === undefined || bot.id === this.companion.id()
        ? null
        : { botId: bot.id, sessionId: job?.sessionId, at: bot.lastMessageAt ?? null };
    },
    { equal: (a, b) => a?.botId === b?.botId && a?.sessionId === b?.sessionId && a?.at === b?.at },
  );
  protected readonly told = computed(() => {
    const read = this.read();
    const told = read === null ? null : this.work.toldBy(read.botId, read.sessionId);
    const id = this.boardId();
    if (!id || !told) return told;
    return {
      ...told,
      asked: told.asked?.boardId === id ? told.asked : null,
      answer: told.answer?.boardId === id ? told.answer : null,
    };
  });
  private readonly now = signal(Date.now());

  constructor() {
    effect(() => {
      const read = this.read();
      if (read !== null) untracked(() => this.work.read(read.botId, read.sessionId));
    });
    const clock = setInterval(() => this.now.set(Date.now()), tickMs);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }

  protected toggle(card: string, botId: string): void {
    this.chosen.set(this.open() === card ? null : { card, botId });
  }

  protected lookOf(botId: string): BotAppearance | null {
    return this.bots.bots().find((bot) => bot.id === botId)?.appearance ?? null;
  }

  protected tintOf(bot: Bot): string {
    return readableGlow(mascotAppearance(bot.id, bot.appearance).eyes);
  }

  /** Approvals that no single job explains, because their golem does several things at once. */
  protected readonly apart = computed<readonly Approval[]>(() => {
    if (this.boardId()) return [];
    const jobs = this.jobs();
    return this.companion
      .approvals()
      .filter(({ botId }) => !jobs.some((job) => job.botId === botId && job.waiting));
  });

  protected asksOf(job: Job): readonly Approval[] {
    return job.waiting
      ? this.companion.approvals().filter((approval) => approval.botId === job.botId)
      : [];
  }

  protected nameOf(botId: string): string {
    return this.bots.bots().find((bot) => bot.id === botId)?.name ?? translate('An agent');
  }

  protected askAbout(job: Job): string {
    if (job.askedBy) return `How is ${job.golem} getting on with the request from ${job.askedBy}?`;
    return `How is ${job.golem} getting on with “${job.label}”?`;
  }

  protected since(at: string): string {
    return sinceWords(at, this.now());
  }

  protected when(at: string): string {
    return shortWhen(at);
  }

  protected clock(at: number): string {
    return shortWhen(new Date(at).toISOString());
  }

  protected readonly request = computed(() => {
    const asked = this.told()?.asked;
    if (!asked) return null;
    const letter = botLetter(asked.content);
    if (!letter) return { text: letterPeek(asked.content, 280), sender: null };
    return {
      text: senderPreview(letter, 280),
      sender: letter.report
        ? translate('Report from {0}', letter.from)
        : translate('Request from {0}', letter.from),
    };
  });

  /** A link opens in the browser, never in place of the app. */
  protected follow(event: Event): void {
    handleRichClick(event);
  }

  protected words(content: string): string {
    return splitInterfaces(content)
      .map((part) => (part.kind === 'markdown' ? part.text : ''))
      .join('\n\n')
      .trim();
  }

  /** A form, a drawing or a file, which needs a conversation around it. */
  protected beyondWords(answer: ChatMessage): boolean {
    return (
      (answer.attachments?.length ?? 0) > 0 ||
      splitInterfaces(answer.content).some((part) => part.kind !== 'markdown')
    );
  }

  protected askToShow(answer: ChatMessage): string {
    return `Show me the last answer of ${this.nameOf(answer.botId)}, with everything in it.`;
  }
}
