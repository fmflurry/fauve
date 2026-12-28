import { Injectable, inject } from '@angular/core';
import { ServerSettingsPort } from '@/modules/bots/core/ports/server-settings.port';

@Injectable()
export class ServerSettingsUseCase {
  readonly port = inject(ServerSettingsPort);
}
