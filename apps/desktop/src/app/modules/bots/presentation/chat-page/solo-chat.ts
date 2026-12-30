import { InjectionToken, type Signal } from '@angular/core';
import type { Approval } from '@fauve/shared';
import type { ComposerSender } from '../chat-composer/chat-composer.component';

export type ReportReply = {
  readonly quote: string;
  readonly placeholder: string;
  readonly send: ComposerSender;
  cancel(): void;
};

/** The chat page as one side of the companion's home: its own chat, without the golem list. */
export type SoloChat = {
  /** The conversation shows. Folded, only the composer does. */
  readonly open: Signal<boolean>;
  /** A page is open beside the golem: it is the main one, and the conversation a region. */
  readonly aside: Signal<boolean>;
  readonly boardId?: Signal<string | undefined>;
  readonly approvals?: Signal<readonly Approval[]>;
  reportReply(): ReportReply | null;
  fold(): void;
  /** Another golem was asked for by name. */
  visit(botId: string): void;
};

export const SOLO_CHAT = new InjectionToken<SoloChat | null>('SOLO_CHAT', { factory: () => null });
