import type { Routes } from '@angular/router';

export const botsRoutes: Routes = [
  {
    path: 'pair',
    loadComponent: () =>
      import('./presentation/phone-setup/pair-phone.component').then((m) => m.PairPhone),
  },
  {
    path: 'notch',
    loadChildren: () => import('./notch.routes').then((module) => module.notchRoutes),
  },
  {
    path: '',
    loadChildren: () => import('./workspace.routes').then((m) => m.workspaceRoutes),
  },
];
