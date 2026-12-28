import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { ScreenHistory, type ScreenEntry } from '@/core/screen-history';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';

@Component({
  selector: 'fauve-delete-bot-dialog',
  templateUrl: './delete-bot-dialog.component.html',
  styleUrl: './delete-bot-dialog.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeleteBotDialog {
  protected readonly tr = translate;

  private readonly facade = inject(BotsFacade);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private returnFocus: HTMLElement | null = null;
  private deletedId: string | null = null;

  readonly bot = this.facade.deleteRequest;

  constructor() {
    effect(() => {
      const bots = this.facade.bots();
      const deleted = this.deletedId;
      if (deleted === null || bots.some((bot) => bot.id === deleted)) {
        return;
      }
      this.deletedId = null;
      afterNextRender(
        () =>
          (
            document.querySelector<HTMLElement>('fauve-bot-list li.selected .row') ??
            document.querySelector<HTMLElement>('fauve-bot-list .row')
          )?.focus(),
        { injector: this.injector },
      );
    });
    const screens = inject(ScreenHistory);
    let screen: ScreenEntry | null = null;
    effect(() => {
      if (this.bot() === null) {
        screen?.close();
        screen = null;
        return;
      }
      untracked(() => {
        screen ??= screens.open(() => {
          screen = null;
          this.cancel();
        });
        this.returnFocus =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        afterNextRender(() => this.buttons()[0]?.focus(), { injector: this.injector });
      });
    });
  }

  cancel(): void {
    this.facade.cancelDelete();
    this.restoreFocus();
  }

  confirm(): void {
    this.deletedId = this.bot()?.id ?? null;
    this.returnFocus = null;
    this.facade.confirmDelete();
  }

  trap(event: Event): void {
    const buttons = this.buttons();
    const first = buttons[0];
    const last = buttons.at(-1);
    if (!(event instanceof KeyboardEvent) || first === undefined || last === undefined) {
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.host.nativeElement.querySelectorAll<HTMLButtonElement>('.dialog button')];
  }

  private restoreFocus(): void {
    const target = this.returnFocus;
    this.returnFocus = null;
    if (target?.isConnected === true) {
      target.focus();
    }
  }
}
