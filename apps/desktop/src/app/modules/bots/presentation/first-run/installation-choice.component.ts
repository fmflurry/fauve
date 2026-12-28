import { felineLooks } from '@fauve/shared/mascot';
import { translate } from '@/core/i18n';
import { AssemblyGuide } from './assembly-guide.component';
import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import type { InstallMode } from '@/connection/host-setup';

@Component({
  imports: [AssemblyGuide],
  selector: 'fauve-installation-choice',
  templateUrl: './installation-choice.component.html',
  styleUrl: './installation-choice.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InstallationChoice {
  protected readonly tr = translate;

  protected readonly guide = felineLooks['fat-chaton'];
  readonly mode = model.required<InstallMode>();
  readonly sourceInstall = input(false);
  readonly gateways = input<readonly string[]>([]);
  readonly roles = [
    {
      id: 'both',
      name: 'Gateway + client',
      get description() {
        return translate('Run your golems and chat with them here.');
      },
      get help() {
        return translate(
          'Start here if this is your first computer. You can connect a phone or another computer later.',
        );
      },
      icon: 'M3 4h18v12H3z M9 20h6 M12 16v4 M7 10h10 M12 7v6',
    },
    {
      id: 'client',
      get name() {
        return translate('Client only');
      },
      get description() {
        return translate('Join a gateway on another computer.');
      },
      get help() {
        return translate(
          'We’ll look for your gateway. Use a one-time code or paste a pairing link to connect.',
        );
      },
      icon: 'M4 5h16v12H4z M2 20h20 M9 11h6 M12 8l3 3-3 3',
    },
    {
      id: 'server',
      get name() {
        return translate('Gateway only');
      },
      get description() {
        return translate('Host golems for your other devices.');
      },
      get help() {
        return translate(
          'Best for an always-on computer. Fauve runs in the menu bar or system tray. Open it there to manage your gateway.',
        );
      },
      icon: 'M3 4h18v6H3z M3 14h18v6H3z M6 7h1 M6 17h1 M16 7h2 M16 17h2',
    },
  ] as const;
}
