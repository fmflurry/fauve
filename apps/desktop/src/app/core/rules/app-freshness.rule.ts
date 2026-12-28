import { compareVersions } from '@fauve/shared';

export type AppSource = 'this-server' | 'another-server' | 'none';

export type AppFreshness = 'current' | 'reload' | 'rebuild-host' | 'update-app';

export function appFreshness(input: {
  readonly appVersion: string;
  readonly serverVersion: string | null;
  readonly source: AppSource;
  readonly reloadedFor: string | null;
}): AppFreshness {
  const { appVersion, serverVersion, source, reloadedFor } = input;
  if (serverVersion === null || compareVersions(serverVersion, appVersion) <= 0) {
    return 'current';
  }
  switch (source) {
    case 'none':
      return 'update-app';
    case 'another-server':
      return 'current';
    case 'this-server':
      return reloadedFor === serverVersion ? 'rebuild-host' : 'reload';
  }
}
