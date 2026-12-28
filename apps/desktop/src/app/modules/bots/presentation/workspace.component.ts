import { ClientShortcuts } from '@/core/client-shortcuts';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SearchFacade } from '@/modules/bots/application/facades/search.facade';
import { isSearchShortcut } from '@/modules/bots/core/rules/search-shortcut';
import { SearchDialog } from './search-dialog/search-dialog.component';
import { VoiceCall } from './voice-call/voice-call.component';

@Component({
  selector: 'fauve-workspace',
  imports: [RouterOutlet, SearchDialog, VoiceCall],
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <div [class.in-call]="!call.active() && (!!call.error() || call.activity().length > 0)">
      <fauve-voice-call #call />
      <div class="content"><router-outlet /></div>
    </div>
    @if (search?.open()) {
      <fauve-search-dialog />
    }
  `,
  styles: `
    :host,
    div {
      display: contents;
    }

    .in-call {
      position: fixed;
      inset: var(--visual-top, 0px) env(safe-area-inset-right) auto env(safe-area-inset-left);
      height: var(--visual-height, 100dvh);
      display: grid;
      grid-template-rows: auto minmax(0, 1fr);
      grid-template-columns: minmax(0, 1fr);
      padding-top: env(safe-area-inset-top);
    }

    .in-call .content {
      display: block;
      overflow: auto;
      --workspace-height: 100%;
      --workspace-position: relative;
      --workspace-inset: auto;
      --sidebar-position: absolute;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Workspace {
  private readonly keys = inject(ClientShortcuts);
  protected readonly search = inject(SearchFacade, { optional: true });

  protected onKey(event: KeyboardEvent): void {
    if (this.search && isSearchShortcut(event, this.keys.apple, this.keys.binding('search'))) {
      event.preventDefault();
      this.search.show();
    }
  }
}
