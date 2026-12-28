import { Injectable, inject, linkedSignal } from '@angular/core';
import { messageMaxLength, type CompanionResult } from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { translate } from '@/core/i18n';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import type { ReportReply } from '../chat-page/solo-chat';
import { routinePreview } from './routine-preview';

type Report = Pick<CompanionResult, 'name' | 'golem' | 'output'>;

// A worker's message ID is private to its own chat. Quote only visible prose in the mascot's chat.
function withQuote(quote: string, text: string): string {
  const room = messageMaxLength - text.length - 4;
  const escaped = quote.replaceAll('@', '＠').replace(/[\\`*_{}[\]<>|~]/g, '\\$&');
  if (room >= escaped.length) return `> ${escaped}\n\n${text}`;
  if (room < 2) return text;
  const part = escaped.slice(0, room - 1).replace(/[\uD800-\uDBFF\\]$/, '');
  return `> ${part}…\n\n${text}`;
}

@Injectable()
export class RoutineReply {
  private readonly companion = inject(CompanionFacade);
  private readonly bots = inject(BotsFacade);
  private readonly connection = inject(GatewayConnection);
  private readonly sessions = inject(SessionsFacade);
  private readonly edit = linkedSignal<ReportReply | null>(() => {
    this.companion.server();
    this.companion.id();
    this.connection.token();
    this.bots.selectedBotId();
    return null;
  });
  readonly active = this.edit.asReadonly();

  start(report: Report): void {
    const mascot = this.companion.face();
    if (!mascot || !this.companion.id() || this.companion.id() !== this.bots.selectedBotId())
      return;
    this.sessions.clearFilter();
    const quote = [
      report.name,
      report.golem === report.name ? '' : report.golem,
      routinePreview(report.output),
    ]
      .filter(Boolean)
      .join(' · ')
      .replace(/\s+/g, ' ');
    const edit: ReportReply = {
      quote,
      placeholder: translate('Reply to {0}', mascot.name),
      cancel: () => this.cancel(),
      send: ({ text, attachments }, sent) => {
        if (this.active() !== edit) return;
        if (!this.bots.send(withQuote(quote, text), undefined, false, undefined, attachments))
          return;
        sent();
        this.cancel();
      },
    };
    this.edit.set(edit);
  }

  cancel(): void {
    this.edit.set(null);
  }
}
