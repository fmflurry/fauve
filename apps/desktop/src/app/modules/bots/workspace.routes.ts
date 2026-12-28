import type { Routes } from '@angular/router';
import { firstRunGuard } from '@/connection/host-setup';
import { botsServicesProviders } from '@/modules/bots/bots-service.providers';

export const workspaceRoutes: Routes = [
  {
    path: '',
    providers: botsServicesProviders(),
    loadComponent: () => import('./presentation/workspace.component').then((m) => m.Workspace),
    children: [
      {
        path: '',
        canActivateChild: [firstRunGuard],
        loadComponent: () =>
          import('@/modules/bots/presentation/front-page/front-page.component').then(
            (module) => module.FrontPage,
          ),
        children: [
          {
            path: '',
            loadComponent: () =>
              import('@/modules/bots/presentation/home-page/home-page.component').then(
                (module) => module.HomePage,
              ),
          },
          {
            path: 'boards',
            loadComponent: () =>
              import('@/modules/bots/presentation/boards-page/boards-page.component').then(
                (module) => module.BoardsPage,
              ),
            children: [
              { path: '', children: [] },
              { path: ':boardId', children: [] },
            ],
          },
          {
            path: 'sketches',
            loadComponent: () =>
              import('@/modules/bots/presentation/sketches-page/sketches-page.component').then(
                (module) => module.SketchesPage,
              ),
            children: [
              { path: '', children: [] },
              { path: ':sketchId', children: [] },
            ],
          },
          ...['channels', 'threads'].map((path) => ({
            path,
            loadComponent: () =>
              import('@/modules/bots/presentation/channels-page/channels-page.component').then(
                (module) => module.ChannelsPage,
              ),
            children: [
              { path: '', children: [] },
              { path: ':channelId', children: [] },
            ],
          })),
          {
            path: 'plugins',
            loadComponent: () =>
              import('@/modules/bots/presentation/shopping/plugins-page.component').then(
                (m) => m.PluginsPage,
              ),
          },
        ],
      },
      {
        path: 'welcome',
        loadComponent: () =>
          import('@/modules/bots/presentation/first-run/first-run.component').then(
            (module) => module.FirstRun,
          ),
      },
      {
        path: 'settings',
        canActivate: [firstRunGuard],
        loadComponent: () =>
          import('@/modules/bots/presentation/settings-page/settings-page.component').then(
            (module) => module.SettingsPage,
          ),
      },
    ],
  },
];
