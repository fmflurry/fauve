import type { TailscaleStatus } from '@fauve/shared';

export const tailscaleCommand = 'tailscale serve --bg 4937';

export type TailscaleMode = TailscaleStatus['mode'];

export function readTailscaleMode(env: NodeJS.ProcessEnv): TailscaleMode {
  const raw = (env.FAUVE_TAILSCALE ?? 'off').trim();
  if (raw === '' || raw === 'off') {
    return 'off';
  }
  if (raw === 'mock' || raw === 'serve') {
    return raw;
  }
  throw new Error('FAUVE_TAILSCALE must be off, mock, or serve');
}

export function tailscaleStatus(env: NodeJS.ProcessEnv): TailscaleStatus {
  const mode = readTailscaleMode(env);
  const command = tailscaleCommand;
  if (mode === 'off') {
    return { mode, hostname: null, url: null, command };
  }
  if (mode === 'mock') {
    return {
      mode,
      hostname: 'fauve.tailnet.ts.net',
      url: 'https://fauve.tailnet.ts.net',
      command,
    };
  }
  const hostname = env.FAUVE_TAILSCALE_HOSTNAME?.trim() ?? '';
  if (hostname.length === 0) {
    return { mode, hostname: null, url: null, command };
  }
  return { mode, hostname, url: `https://${hostname}`, command };
}
