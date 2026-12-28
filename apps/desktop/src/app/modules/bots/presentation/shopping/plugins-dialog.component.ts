import { PluginSkeleton } from '../user-plugins/plugin-skeleton.component';
import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { ShoppingListView } from './shopping-list.component';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';

@Component({
  selector: 'fauve-plugins-dialog',
  imports: [PluginSkeleton, ShoppingListView],
  templateUrl: './plugins-dialog.component.html',
  styleUrl: './plugins-dialog.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginsDialog {
  protected readonly tr = translate;

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly shop = inject(ShoppingFacade);
  readonly bots = inject(BotsFacade);
  private readonly sessions = inject(SessionsFacade);
  private readonly sidebar = inject(SidebarState);
  readonly privateBots = computed(() =>
    this.bots.bots().filter((bot) => !this.shop.list()?.sharedBotIds?.includes(bot.id)),
  );
  readonly target = signal(
    this.privateBots().find((bot) => bot.id === this.bots.selectedBotId())?.id ??
      this.privateBots()[0]?.id ??
      '',
  );
  readonly failure = signal('');
  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }
  readonly workspace = input(false);
  back() {
    this.shop.view.set(this.workspace() ? null : 'list');
  }
  close() {
    this.shop.view.set(null);
  }
  delegate(revision: number) {
    const id = this.target();
    if (!this.shop.list()?.agents || !this.privateBots().some((bot) => bot.id === id)) return;
    if (this.bots.selectedBotId() !== id) this.bots.selectBot(id);
    const filter = this.sessions.filter();
    if (filter) this.sessions.toggleFilter(filter);
    if (
      !this.bots.send('Prépare mon panier de courses (liste n°' + revision + ')', undefined, false)
    ) {
      this.failure.set(translate('Could not send. Check the conversation and try again.'));
      return;
    }
    if (this.sidebar.phone()) this.sidebar.setOpen(false);
    this.close();
  }
}
