import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
} from '@angular/core';
import { channelParticipantsMax, channelTitleMaxLength, type Bot } from '@fauve/shared';
import { closeOnBack } from '@/core/screen-history';
import { ChannelsFacade } from '@/modules/bots/application/facades/channels.facade';
import { editChoiceIds, golemChoice } from '@/modules/bots/core/rules/channel-edit';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { inputValue } from '@/modules/bots/presentation/input-value';

type Row = {
  readonly id: string;
  readonly name: string;
  readonly golem: Bot | null;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly lock: 'bearer' | 'limit' | null;
};

@Component({
  selector: 'fauve-channel-edit-dialog',
  imports: [BotAvatar],
  templateUrl: './channel-edit-dialog.component.html',
  styleUrl: './channel-edit-dialog.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelEditDialog {
  protected readonly tr = translate;

  protected readonly facade = inject(ChannelsFacade);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly returnFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  readonly golems = input.required<readonly Bot[]>();

  protected readonly titleMaxLength = channelTitleMaxLength;
  protected readonly participantsMax = channelParticipantsMax;
  protected readonly draft = this.facade.editDraft;
  protected readonly thread = computed(() => this.facade.channel()?.messageThread);
  protected readonly rows = computed((): Row[] => {
    const channel = this.facade.channel();
    const draft = this.draft();
    if (channel === null || draft === null) {
      return [];
    }
    const byId = new Map(this.golems().map((golem) => [golem.id, golem]));
    return editChoiceIds(
      this.golems().map((golem) => golem.id),
      channel,
    ).map((id) => {
      const golem = byId.get(id) ?? null;
      return {
        id,
        name: golem?.name ?? translate('Deleted agent'),
        golem,
        ...golemChoice(draft, channel.bearerId, id),
      };
    });
  });
  protected readonly target = computed(() => {
    const steering = this.draft()?.steering;
    return typeof steering === 'object' ? steering.steerTo : null;
  });

  protected onSteering(event: Event): void {
    const value = inputValue(event);
    if (value === 'auto' || value === 'queue') this.facade.editSteering(value);
    else if (value.startsWith('golem:')) this.facade.editSteering({ steerTo: value.slice(6) });
  }

  protected readonly leaving = computed(() => {
    const names = new Map(this.rows().map((row) => [row.id, row.name]));
    return this.facade.editLeaving().map((id) => names.get(id) ?? translate('An agent'));
  });

  constructor() {
    closeOnBack(() => this.cancel());
    afterNextRender(() =>
      this.host.nativeElement.querySelector<HTMLInputElement>('input')?.focus(),
    );
  }

  protected onTitle(event: Event): void {
    this.facade.editTitle(inputValue(event));
  }

  protected toggle(golemId: string): void {
    this.facade.toggleEditGolem(golemId);
  }

  protected save(event: Event): void {
    event.preventDefault();
    this.facade.saveEdit();
  }

  protected cancel(): void {
    this.facade.cancelEdit();
    if (this.returnFocus?.isConnected === true) {
      this.returnFocus.focus();
    }
  }
}
