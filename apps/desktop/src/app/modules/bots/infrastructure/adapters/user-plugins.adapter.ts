import { inject, Injectable } from '@angular/core';
import {
  type AgendaCommand,
  type CalendarOperation,
  type PluginDesign,
  type PluginTemplate,
  userPluginState,
  userPluginManifest,
  type PluginCommand,
} from '@fauve/shared';
import { UserPluginsPort } from '@/modules/bots/core/ports/user-plugins.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
@Injectable()
export class UserPluginsAdapter extends UserPluginsPort {
  private readonly endpoint = inject(GatewayEndpoint);
  agenda(cmd?: AgendaCommand) {
    const path = '/v1/plugins/agenda';
    return cmd ? this.endpoint.post(path, cmd) : this.endpoint.get(path);
  }
  calendar(pluginId: string, revision: string, operation: CalendarOperation) {
    return this.endpoint.post('/v1/plugins/calendar', { pluginId, revision, operation });
  }
  draftTemplate(idea: string, pluginId: string, template: PluginTemplate, signal: AbortSignal) {
    return this.endpoint.post('/v1/plugins/draft', { idea, pluginId, template }, signal);
  }
  async draft(
    idea: string,
    signal: AbortSignal,
    upgrade?: { pluginId: string; design: PluginDesign },
  ) {
    return userPluginManifest.parse(
      await this.endpoint.post('/v1/plugins/draft', { idea, ...upgrade }, signal),
    );
  }
  async installed(change?: PluginCommand) {
    const path = '/v1/plugins';
    return userPluginState
      .array()
      .parse(await (change ? this.endpoint.post(path, change) : this.endpoint.get(path)));
  }
  async catalog(publish?: { pluginId: string; revision: string }) {
    const path = '/v1/plugins/catalog';
    return userPluginManifest
      .array()
      .parse(await (publish ? this.endpoint.post(path, publish) : this.endpoint.get(path)));
  }
}
