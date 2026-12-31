import { translate } from '@/core/i18n';
import { ActionFeedback } from '@/core/action-feedback';
import { ClientShortcuts } from '@/core/client-shortcuts';
import { DesktopUpdates } from '@/core/desktop-updates';
import { CoderDiscovery } from '@/connection/coder-discovery';
import { isTauriRuntime } from '@/connection/gateway-connection';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { KeyboardViewport } from '@/core/keyboard-viewport';
import { Preferences } from '@/core/preferences';
import { UpdatePrompt } from './update-prompt.component';
import { UpdateArrival } from '@/core/update-arrival';
import { VisualFrameWatch } from '@/core/visual-viewport';
import { ContextMenuHost } from '@/context-menu/context-menu-host.component';

@Component({
  imports: [RouterOutlet, ContextMenuHost, UpdatePrompt],
  selector: 'fauve-root',
  styleUrl: './app.component.css',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
})
export class App {
  protected readonly tr = translate;

  private readonly keys = inject(ClientShortcuts);
  readonly arrival = inject(UpdateArrival);
  readonly updates = inject(DesktopUpdates);
  private readonly router = inject(Router);

  private readonly feedback = inject(ActionFeedback);
  private readonly pending = computed(
    () => this.feedback.pending() > 0 || !!this.router.currentNavigation(),
  );
  protected readonly working = signal(false);

  constructor() {
    effect((onCleanup) => {
      if (!this.pending()) {
        this.working.set(false);
        return;
      }
      // Instant actions already have a pressed state. Avoid flashing a loader for them.
      const delay = setTimeout(() => this.working.set(true), 120);
      onCleanup(() => clearTimeout(delay));
    });
    if (isTauriRuntime() && !window.location.pathname.startsWith('/notch')) {
      inject(CoderDiscovery);
      void this.updates.start();
    }
    inject(Preferences);
    inject(KeyboardViewport);
    inject(VisualFrameWatch);
  }

  onKey(event: KeyboardEvent): void {
    if (this.keys.matches('settings', event)) {
      event.preventDefault();
      void this.router.navigateByUrl('/settings');
    }
  }
}
