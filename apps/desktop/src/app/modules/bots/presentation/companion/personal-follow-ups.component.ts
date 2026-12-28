import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { FollowUp } from '@fauve/shared';
import { FollowUpsFacade } from '@/modules/bots/application/facades/follow-ups.facade';
import { SheetDialog } from '@/modules/bots/presentation/sheet-dialog/sheet-dialog.component';

@Component({
  selector: 'fauve-personal-follow-ups',
  imports: [SheetDialog],
  providers: [FollowUpsFacade],
  templateUrl: './personal-follow-ups.component.html',
  styleUrl: './personal-follow-ups.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PersonalFollowUps {
  protected readonly tr = translate;

  protected readonly feed = inject(FollowUpsFacade);
  readonly available = computed(() => !!this.feed.view());
  readonly visible = computed(() => this.feed.today().length > 0);
  protected readonly tab = signal<'Open' | 'History' | 'Chats' | null>(null);
  protected readonly tabs = ['Open', 'History', 'Chats'] as const;
  protected readonly list = computed(() =>
    this.feed.rows().filter((i) => i.closed === (this.tab() === 'History')),
  );
  protected readonly removing = signal<string | null>(null);

  open() {
    this.removing.set(null);
    this.tab.set(this.feed.view()?.chats.some((c) => c.enabled) ? 'Open' : 'Chats');
    this.feed.request();
  }
  protected change(item: FollowUp, kind: 'done' | 'dismiss' | 'snooze' | 'undo' | 'reopen') {
    this.feed.request({ kind, id: item.id, revision: item.revision });
  }
  protected automate(event: Event, item: FollowUp) {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    this.feed.request({
      kind: 'automate',
      id: item.id,
      revision: item.revision,
      prompt: String(form.get('prompt')),
      name: String(form.get('name')),
      schedule: String(form.get('schedule')),
      quiet: form.has('quiet'),
    });
  }
}
