import type { Routes } from '@angular/router';
import { NotchWindowFacade } from '@/modules/bots/application/facades/notch-window.facade';
import { NotchWindowPort } from '@/modules/bots/core/ports/notch.port';
import { TauriNotchWindowAdapter } from '@/modules/bots/infrastructure/adapters/tauri-notch.adapter';

export const notchRoutes: Routes = [
  {
    path: '',
    providers: [NotchWindowFacade, { provide: NotchWindowPort, useClass: TauriNotchWindowAdapter }],
    loadComponent: () =>
      import('@/modules/bots/presentation/notch-pill/notch-pill.component').then(
        (module) => module.NotchPill,
      ),
  },
];
