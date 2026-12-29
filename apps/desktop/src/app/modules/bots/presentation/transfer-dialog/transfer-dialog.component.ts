import { translate } from '@/core/i18n';
import {
  Component,
  ChangeDetectionStrategy,
  afterNextRender,
  ElementRef,
  viewChild,
  signal,
  computed,
  effect,
  inject,
  input,
  output,
} from '@angular/core';
import { Router } from '@angular/router';
import { channelParticipantsMax } from '@fauve/shared';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import { ChannelsFacade } from '@/modules/bots/application/facades/channels.facade';
import { channelsProviders } from '@/modules/bots/channels.providers';

@Component({
  selector: 'fauve-transfer-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [channelsProviders()],
  templateUrl: './transfer-dialog.component.html',
  styleUrl: './transfer-dialog.component.css',
})
export class TransferDialog {
  protected readonly tr = translate;

  readonly first = input.required<ChatMessage>();
  readonly rows = input.required<readonly ChatMessage[]>();
  readonly bots = input.required<readonly { id: string; name: string }[]>();
  readonly closed = output<void>();
  private readonly api = inject(ChannelsFacade);
  private readonly router = inject(Router);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly running = input(false);
  readonly waiting = signal(false);
  readonly all = signal(false);
  readonly picked = signal<string[]>([]);
  readonly participants = signal<string[]>([]);
  readonly channels = computed(() =>
    this.api
      .channels()
      .filter((c) => !c.messageThread && c.state === 'active' && !c.running && c.bearerId),
  );
  readonly target = signal('');
  readonly title = signal('');
  readonly busy = signal(false);
  private readonly transferError = signal('');
  readonly error = computed(() => this.transferError() || this.api.error());
  readonly max = channelParticipantsMax;
  readonly author = computed(
    () => this.bots().find((b) => b.id === this.first().botId)?.name ?? translate('Agent'),
  );
  readonly messages = computed(() => this.rows().filter((row) => row.botId === this.first().botId));
  constructor() {
    effect(() => {
      if (this.waiting() && !this.running()) {
        this.waiting.set(false);
        this.submit();
      }
    });
    afterNextRender(() => {
      this.picked.set([this.first().id]);
      this.dialog().nativeElement.showModal();
      this.dialog()
        .nativeElement.querySelector('[data-first]')
        ?.scrollIntoView?.({ block: 'center' });
    });
    this.api.load();
  }
  toggle(id: string, participants = false): void {
    const list = participants ? this.participants : this.picked;
    list.update((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  }
  submit(): void {
    if (this.busy()) return;
    if (this.all() && this.running()) {
      this.waiting.set(true);
      return;
    }
    this.busy.set(true);
    const { botId, sessionId } = this.first();
    this.api.transfer(
      {
        botId,
        source: this.all() && sessionId ? { sessionId } : { messageIds: this.picked() },
        destination: this.target() || {
          title: this.title(),
          bearerId: botId,
          participants: this.participants(),
        },
      },
      (channel) => {
        this.closed.emit();
        void this.router.navigate(['/channels', channel.id]);
      },
      (reason) => {
        this.busy.set(false);
        this.transferError.set(reason);
      },
    );
  }
}
