import { translate } from '@/core/i18n';
import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { openExternal } from '@/context-menu/clipboard';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';

@Component({
  selector: 'fauve-apple-apps-card',
  imports: [DatePipe],
  templateUrl: './apple-apps-card.component.html',
  styleUrls: ['../connectors-card/connector-controls.css', './apple-apps-card.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppleAppsCard {
  protected readonly tr = translate;

  private readonly edits = inject(ContextEditFacade);

  readonly status = this.edits.appleStatus;
  readonly access = this.edits.appleAccess;
  readonly asking = this.edits.appleAsking;
  readonly error = this.edits.error;
  readonly granted = computed(
    () => this.access()?.filter((entry) => entry.access === 'granted').length ?? 0,
  );
  readonly refused = computed(
    () => this.access()?.filter((entry) => entry.access === 'denied').length ?? 0,
  );
  readonly unansweredApps = computed(
    () =>
      this.access()
        ?.filter((entry) => entry.access === 'failed')
        .map((entry) => entry.app) ?? [],
  );
  readonly accessLabel = {
    get granted() {
      return translate('Allowed');
    },
    get denied() {
      return translate('Refused');
    },
    get failed() {
      return translate('No answer');
    },
  } as const;

  constructor() {
    this.edits.loadAppleAppsStatus();
  }

  connect(): void {
    this.edits.connectAppleApps();
  }

  ask(): void {
    this.edits.askAppleAccess();
  }

  openAutomationSettings(): void {
    void openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation');
  }
}
