import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { pairingOrigin } from './pairing-address';

export type Discovery = { gateways: string[]; tailscale: boolean };

async function reachable(origin: string, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(origin + '/v1/pairing/discovery', {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal,
    });
    if (
      response.status !== 200 ||
      !response.headers.get('content-type')?.startsWith('application/json')
    )
      return false;
    const marker: unknown = await response.json();
    return (
      !!marker &&
      typeof marker === 'object' &&
      'service' in marker &&
      marker.service === 'fauve' &&
      'pairing' in marker &&
      marker.pairing === 1
    );
  } catch {
    return false;
  }
}

@Injectable({ providedIn: 'root' })
export class GatewayDiscovery {
  async search(known: string[], signal: AbortSignal): Promise<Discovery> {
    const found: string[] = [];
    const checked = new Set<string>();
    const stop = new AbortController();
    const cancel = () => stop.abort();
    if (signal.aborted) return { gateways: [], tailscale: false };
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, 3500);
    const deadline = new Promise<void>((resolve) =>
      stop.signal.addEventListener('abort', () => resolve(), { once: true }),
    );
    const check = (urls: string[]) =>
      Promise.all(
        urls.map(async (raw) => {
          const url = pairingOrigin(raw);
          if (stop.signal.aborted || !url || checked.has(url) || checked.size >= 24) return;
          checked.add(url);
          if ((await reachable(url, stop.signal)) && !stop.signal.aborted) found.push(url);
        }),
      );
    let tailscale = false;
    const directory = invoke<string[] | null>('gateway_candidates')
      .then(async (peers) => {
        if (!Array.isArray(peers) || stop.signal.aborted) return;
        tailscale = true;
        await check(peers);
      })
      .catch(() => undefined);
    try {
      await Promise.race([Promise.all([check(known.slice(0, 12)), directory]), deadline]);
      return { gateways: found.sort(), tailscale };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      cancel();
    }
  }
}
