import type {
  AgendaCommand,
  CalendarOperation,
  PluginDesign,
  PluginTemplate,
  PluginCommand,
  UserPlugin,
  UserPluginManifest,
} from '@fauve/shared';
export abstract class UserPluginsPort {
  abstract agenda(cmd?: AgendaCommand): Promise<unknown>;
  abstract calendar(
    pluginId: string,
    revision: string,
    operation: CalendarOperation,
  ): Promise<unknown>;
  abstract draftTemplate(
    idea: string,
    pluginId: string,
    template: PluginTemplate,
    signal: AbortSignal,
  ): Promise<unknown>;
  abstract draft(
    idea: string,
    signal: AbortSignal,
    upgrade?: { pluginId: string; design: PluginDesign },
  ): Promise<UserPluginManifest>;
  abstract installed(change?: PluginCommand): Promise<UserPlugin[]>;
  abstract catalog(publish?: { pluginId: string; revision: string }): Promise<UserPluginManifest[]>;
}
