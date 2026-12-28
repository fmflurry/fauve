import { UserPluginsPort } from '@/modules/bots/core/ports/user-plugins.port';
import { UserPluginsAdapter } from '@/modules/bots/infrastructure/adapters/user-plugins.adapter';
import { ShoppingPort } from '@/modules/bots/core/ports/shopping.port';
import { ShoppingGatewayAdapter } from '@/modules/bots/infrastructure/adapters/shopping-gateway.adapter';
import {
  effect,
  inject,
  provideEnvironmentInitializer,
  untracked,
  type EnvironmentProviders,
  type Provider,
} from '@angular/core';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { HostSetup } from '@/connection/host-setup';
import { BrowserLivePort } from '@/modules/bots/core/ports/browser-live.port';
import { BrowserLiveAdapter } from '@/modules/bots/infrastructure/adapters/browser-live.adapter';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';
import {
  BrowserFullscreenAdapter,
  TauriFullscreenAdapter,
} from '@/modules/bots/infrastructure/adapters/fullscreen.adapter';
import { BrowserPushPort } from '@/modules/bots/core/ports/browser-push.port';
import { BrowserPushAdapter } from '@/modules/bots/infrastructure/adapters/browser-push.adapter';
import { NotificationTaps } from '@/modules/bots/application/services/notification-taps';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { NotchFacade } from '@/modules/bots/application/facades/notch.facade';
import { NotchPort } from '@/modules/bots/core/ports/notch.port';
import { TauriNotchAdapter } from '@/modules/bots/infrastructure/adapters/tauri-notch.adapter';
import { CreateBotUseCase } from '@/modules/bots/application/use-cases/create-bot.use-case';
import { UpdateBotUseCase } from '@/modules/bots/application/use-cases/update-bot.use-case';
import { BotLayoutUseCase } from '@/modules/bots/application/use-cases/bot-layout.use-case';
import { DecideApprovalUseCase } from '@/modules/bots/application/use-cases/decide-approval.use-case';
import { ListApprovalsUseCase } from '@/modules/bots/application/use-cases/list-approvals.use-case';
import { LoadBotContextUseCase } from '@/modules/bots/application/use-cases/load-bot-context.use-case';
import { ListBotsUseCase } from '@/modules/bots/application/use-cases/list-bots.use-case';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { LoadProviderUsageUseCase } from '@/modules/bots/application/use-cases/load-provider-usage.use-case';
import { ProviderSignInUseCase } from '@/modules/bots/application/use-cases/provider-sign-in.use-case';
import { FallbackChoicesFacade } from '@/modules/bots/application/facades/fallback-choices.facade';
import { ProviderUsageFacade } from '@/modules/bots/application/facades/provider-usage.facade';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';
import { HostMcpUseCase } from '@/modules/bots/application/use-cases/host-mcp.use-case';
import { HostMcpPort } from '@/modules/bots/core/ports/host-mcp.port';
import { ListModelsUseCase } from '@/modules/bots/application/use-cases/list-models.use-case';
import { AgentSignInUseCase } from '@/modules/bots/application/use-cases/agent-sign-in.use-case';
import { AgentSignInPort } from '@/modules/bots/core/ports/agent-sign-in.port';
import { ProviderUsagePort } from '@/modules/bots/core/ports/provider-usage.port';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';
import { VoiceUseCase } from '@/modules/bots/application/use-cases/voice.use-case';
import { VoicePort } from '@/modules/bots/core/ports/voice.port';
import { VoiceRecorderPort } from '@/modules/bots/core/ports/voice-recorder.port';
import { VoiceGatewayAdapter } from '@/modules/bots/infrastructure/adapters/voice-gateway.adapter';
import { BrowserVoiceRecorderAdapter } from '@/modules/bots/infrastructure/adapters/browser-voice-recorder.adapter';
import { LoadModelLabelUseCase } from '@/modules/bots/application/use-cases/load-model-label.use-case';
import { LoadMessagesUseCase } from '@/modules/bots/application/use-cases/load-messages.use-case';
import { SendMessageUseCase } from '@/modules/bots/application/use-cases/send-message.use-case';
import { StopTurnUseCase } from '@/modules/bots/application/use-cases/stop-turn.use-case';
import { ContextGaugeUseCase } from '@/modules/bots/application/use-cases/context-gauge.use-case';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import { MessageActionsUseCase } from '@/modules/bots/application/use-cases/message-actions.use-case';
import { EditContextUseCase } from '@/modules/bots/application/use-cases/edit-context.use-case';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';
import { ServerIconFacade } from '@/modules/bots/application/facades/server-icon.facade';
import { ServerIconImagePort } from '@/modules/bots/core/ports/server-icon-image.port';
import { CanvasServerIconAdapter } from '@/modules/bots/infrastructure/adapters/canvas-server-icon.adapter';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { ServerSettingsPort } from '@/modules/bots/core/ports/server-settings.port';
import { BotContextPort } from '@/modules/bots/core/ports/bot-context.port';
import { CreateBotPort } from '@/modules/bots/core/ports/create-bot.port';
import { UpdateBotPort } from '@/modules/bots/core/ports/update-bot.port';
import { BotLayoutPort } from '@/modules/bots/core/ports/bot-layout.port';
import { DecideApprovalPort } from '@/modules/bots/core/ports/decide-approval.port';
import { GatewayInfoPort } from '@/modules/bots/core/ports/gateway-info.port';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { ListApprovalsPort } from '@/modules/bots/core/ports/list-approvals.port';
import { ListBotsPort } from '@/modules/bots/core/ports/list-bots.port';
import { LoadMessagesPort } from '@/modules/bots/core/ports/load-messages.port';
import { SendMessagePort } from '@/modules/bots/core/ports/send-message.port';
import { StopTurnPort } from '@/modules/bots/core/ports/stop-turn.port';
import { ContextGaugePort } from '@/modules/bots/core/ports/context-gauge.port';
import { MessageActionsPort } from '@/modules/bots/core/ports/message-actions.port';
import { ContextEditPort } from '@/modules/bots/core/ports/context-edit.port';
import { BotsGatewayAdapter } from '@/modules/bots/infrastructure/adapters/bots-gateway.adapter';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';
import { ComputerAgent } from '@/modules/bots/application/services/computer-agent';
import { ComputersUseCase } from '@/modules/bots/application/use-cases/computers.use-case';
import { ComputerShellPort, ComputersPort } from '@/modules/bots/core/ports/computers.port';
import { MembersPort } from '@/modules/bots/core/ports/members.port';
import { MembersUseCase } from '@/modules/bots/application/use-cases/members.use-case';
import { MembersFacade } from '@/modules/bots/application/facades/members.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { WorkFacade } from '@/modules/bots/application/facades/work.facade';
import { CompanionUseCase } from '@/modules/bots/application/use-cases/companion.use-case';
import { CompanionPort } from '@/modules/bots/core/ports/companion.port';
import { CompanionGatewayAdapter } from '@/modules/bots/infrastructure/adapters/companion-gateway.adapter';
import { MembersGatewayAdapter } from '@/modules/bots/infrastructure/adapters/members-gateway.adapter';
import { BackupsFacade } from '@/modules/bots/application/facades/backups.facade';
import { RecapFacade } from '@/modules/bots/application/facades/recap.facade';
import { SearchFacade } from '@/modules/bots/application/facades/search.facade';
import { PlaceOpener } from '@/modules/bots/application/services/place-opener';
import { BackupsUseCase } from '@/modules/bots/application/use-cases/backups.use-case';
import { InsightUseCase } from '@/modules/bots/application/use-cases/insight.use-case';
import { BackupsPort } from '@/modules/bots/core/ports/backups.port';
import { InsightPort } from '@/modules/bots/core/ports/insight.port';
import { BackupsGatewayAdapter } from '@/modules/bots/infrastructure/adapters/backups-gateway.adapter';
import { InsightGatewayAdapter } from '@/modules/bots/infrastructure/adapters/insight-gateway.adapter';
import { SecretsPort } from '@/modules/bots/core/ports/secrets.port';
import { SecretsUseCase } from '@/modules/bots/application/use-cases/secrets.use-case';
import { SecretsFacade } from '@/modules/bots/application/facades/secrets.facade';
import { SecretsGatewayAdapter } from '@/modules/bots/infrastructure/adapters/secrets-gateway.adapter';
import { ComputersGatewayAdapter } from '@/modules/bots/infrastructure/adapters/computers-gateway.adapter';
import { TauriComputerShellAdapter } from '@/modules/bots/infrastructure/adapters/tauri-computer-shell.adapter';
import { LiveSync } from '@/modules/bots/application/services/live-sync';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { SessionChanges } from '@/modules/bots/application/services/session-changes';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { SessionsUseCase } from '@/modules/bots/application/use-cases/sessions.use-case';
import { SessionsPort } from '@/modules/bots/core/ports/sessions.port';
import { SessionsGatewayAdapter } from '@/modules/bots/infrastructure/adapters/sessions-gateway.adapter';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { BoardsPort } from '@/modules/bots/core/ports/boards.port';
import { BoardsGatewayAdapter } from '@/modules/bots/infrastructure/adapters/boards-gateway.adapter';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { BotEventsPort } from '@/modules/bots/core/ports/bot-events.port';
import { BotEventsAdapter } from '@/modules/bots/infrastructure/adapters/bot-events.adapter';
import { DeviceOriginFacade } from '@/modules/bots/application/facades/device-origin.facade';
import { DeviceOriginUseCase } from '@/modules/bots/application/use-cases/device-origin.use-case';
import { DeviceOriginPort } from '@/modules/bots/core/ports/device-origin.port';
import { DeviceOriginAdapter } from '@/modules/bots/infrastructure/adapters/device-origin.adapter';

export function botsServicesProviders(): (Provider | EnvironmentProviders)[] {
  return [
    BotsFacade,
    NotchFacade,
    ListBotsUseCase,
    CreateBotUseCase,
    UpdateBotUseCase,
    BotLayoutUseCase,
    LoadMessagesUseCase,
    SendMessageUseCase,
    StopTurnUseCase,
    ContextGaugeUseCase,
    ContextGaugeFacade,
    MessageActionsUseCase,
    EditContextUseCase,
    ContextEditFacade,
    ServerSettingsUseCase,
    ServerSettingsFacade,
    ServerIconFacade,
    ListApprovalsUseCase,
    DecideApprovalUseCase,
    LoadBotContextUseCase,
    LoadModelLabelUseCase,
    ListAgentsUseCase,
    ListModelsUseCase,
    LoadProviderUsageUseCase,
    ProviderSignInUseCase,
    ProviderSignInFacade,
    ProviderUsageFacade,
    FallbackChoicesFacade,
    HostMcpUseCase,
    HostMcpFacade,
    AgentSignInUseCase,
    GatewayEndpoint,
    { provide: UserPluginsPort, useClass: UserPluginsAdapter },
    { provide: ShoppingPort, useClass: ShoppingGatewayAdapter },
    BotsGatewayAdapter,
    { provide: GatewayUrlPort, useExisting: GatewayConnection },
    { provide: ListBotsPort, useExisting: BotsGatewayAdapter },
    { provide: CreateBotPort, useExisting: BotsGatewayAdapter },
    { provide: UpdateBotPort, useExisting: BotsGatewayAdapter },
    { provide: BotLayoutPort, useExisting: BotsGatewayAdapter },
    { provide: LoadMessagesPort, useExisting: BotsGatewayAdapter },
    { provide: SendMessagePort, useExisting: BotsGatewayAdapter },
    { provide: StopTurnPort, useExisting: BotsGatewayAdapter },
    { provide: ContextGaugePort, useExisting: BotsGatewayAdapter },
    { provide: MessageActionsPort, useExisting: BotsGatewayAdapter },
    { provide: ContextEditPort, useExisting: BotsGatewayAdapter },
    { provide: ListApprovalsPort, useExisting: BotsGatewayAdapter },
    { provide: DecideApprovalPort, useExisting: BotsGatewayAdapter },
    { provide: BotContextPort, useExisting: BotsGatewayAdapter },
    { provide: GatewayInfoPort, useExisting: BotsGatewayAdapter },
    { provide: ProviderUsagePort, useExisting: BotsGatewayAdapter },
    { provide: HostMcpPort, useExisting: BotsGatewayAdapter },
    { provide: AgentSignInPort, useExisting: BotsGatewayAdapter },
    { provide: ServerSettingsPort, useExisting: BotsGatewayAdapter },
    { provide: ServerIconImagePort, useClass: CanvasServerIconAdapter },
    { provide: BrowserLivePort, useClass: BrowserLiveAdapter },
    {
      provide: FullscreenPort,
      useClass: isTauriRuntime() ? TauriFullscreenAdapter : BrowserFullscreenAdapter,
    },
    { provide: BrowserPushPort, useClass: BrowserPushAdapter },
    VoiceUseCase,
    VoiceFacade,
    { provide: VoicePort, useClass: VoiceGatewayAdapter },
    { provide: VoiceRecorderPort, useClass: BrowserVoiceRecorderAdapter },
    NotificationTaps,
    provideEnvironmentInitializer(() => inject(NotificationTaps).follow()),
    { provide: NotchPort, useClass: TauriNotchAdapter },
    provideEnvironmentInitializer(() => inject(NotchFacade).start()),
    ComputersUseCase,
    ComputersFacade,
    ComputerAgent,
    { provide: ComputersPort, useClass: ComputersGatewayAdapter },
    { provide: ComputerShellPort, useClass: TauriComputerShellAdapter },
    provideEnvironmentInitializer(() => void inject(ComputerAgent)),
    DeviceOriginUseCase,
    DeviceOriginFacade,
    { provide: DeviceOriginPort, useClass: DeviceOriginAdapter },
    provideEnvironmentInitializer(() => {
      const host = inject(HostSetup);
      const origin = inject(DeviceOriginFacade);
      effect(() => {
        if (host.wizard()) return;
        untracked(() => {
          void host.wizardPending().then((pending) => {
            if (!pending) origin.load();
          });
        });
      });
    }),
    MembersUseCase,
    MembersFacade,
    { provide: MembersPort, useClass: MembersGatewayAdapter },
    CompanionFacade,
    WorkFacade,
    CompanionUseCase,
    { provide: CompanionPort, useClass: CompanionGatewayAdapter },
    BoardsUseCase,
    BoardChanges,
    { provide: BoardsPort, useClass: BoardsGatewayAdapter },
    SketchChanges,
    ChannelChanges,
    SessionsUseCase,
    SessionChanges,
    SessionsFacade,
    { provide: SessionsPort, useClass: SessionsGatewayAdapter },
    SecretsUseCase,
    SecretsFacade,
    { provide: SecretsPort, useClass: SecretsGatewayAdapter },
    BackupsUseCase,
    BackupsFacade,
    { provide: BackupsPort, useClass: BackupsGatewayAdapter },
    InsightUseCase,
    { provide: InsightPort, useClass: InsightGatewayAdapter },
    SearchFacade,
    PlaceOpener,
    RecapFacade,
    provideEnvironmentInitializer(() => inject(RecapFacade).start()),
    LiveSync,
    { provide: BotEventsPort, useClass: BotEventsAdapter },
    provideEnvironmentInitializer(() => void inject(LiveSync)),
  ];
}
