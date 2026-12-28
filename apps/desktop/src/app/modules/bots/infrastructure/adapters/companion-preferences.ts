import { Injectable, inject } from '@angular/core';
import { preferenceReplySchema, type PreferenceArea, type PreferenceReply } from '@fauve/shared';
import { connectionNameFromUrl } from '@/connection/connection-book';
import { GatewayConnection } from '@/connection/gateway-connection';
import { DesktopUpdates } from '@/core/desktop-updates';
import { Preferences } from '@/core/preferences';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { readUsageFilter } from '@/modules/bots/core/rules/usage-filter';

@Injectable({ providedIn: 'root' })
export class CompanionPreferences {
  private readonly connection = inject(GatewayConnection);
  private readonly home = inject(HomeViewState);
  private readonly preferences = inject(Preferences);
  private readonly updates = inject(DesktopUpdates);

  read(area: PreferenceArea): PreferenceReply | null {
    const reply = preferenceReplySchema.safeParse(this.select(area));
    return reply.success ? reply.data : null;
  }

  private select(area: PreferenceArea): PreferenceReply {
    const p = this.preferences;
    switch (area) {
      case 'general':
        return {
          area,
          data: {
            theme: p.theme().id,
            interfaceSize: p.interfaceSize(),
            sendShortcut: p.sendShortcut(),
            showTimes: p.showTimes(),
            codeLines: p.codeLines(),
            imageSize: p.imageSize(),
            discreetGolems: p.discreetGolems(),
            vimKeys: p.vimKeys(),
            mailApp: p.mailApp(),
            automaticUpdates: this.updates.enabled(),
          },
        };
      case 'companion':
        return { area, data: { entry: this.home.entry() } };
      case 'servers': {
        const current = this.connection
          .connections()
          .find((row) => row.id === this.connection.activeId());
        // A default name can be a private hostname. Never send names of other connections.
        const alias =
          current &&
          current.name !== connectionNameFromUrl(current.url) &&
          /^[\p{L}\p{N} _-]{1,40}$/u.test(current.name)
            ? current.name
            : null;
        return { area, data: { alias } };
      }
      case 'usage': {
        const { type, golems } = readUsageFilter(this.connection.activeId());
        return {
          area,
          data: {
            type,
            golems: [...golems],
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
        };
      }
    }
  }
}
