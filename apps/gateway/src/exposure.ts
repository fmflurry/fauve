import type { PeerPolicy } from './peer-guard.js';
import type { PrivateNetworks } from './private-networks.js';
import { isTailnetAddress } from './tailnet-host.js';

const loopbackHosts = new Set(['127.0.0.1', '::1', 'localhost']);

export function exposureNotes(input: {
  readonly host: string;
  readonly port: number;
  readonly tls: { readonly host: string; readonly port: number } | null;
  readonly peers: PeerPolicy;
  readonly networks: PrivateNetworks;
}): string[] {
  const notes: string[] = [];
  if (!loopbackHosts.has(input.host) && !isTailnetAddress(input.host)) {
    const remedy =
      input.tls === null
        ? 'Keep FAUVE_HOST on 127.0.0.1 and set FAUVE_TLS_CERT and FAUVE_TLS_KEY to serve HTTPS.'
        : `Keep FAUVE_HOST on 127.0.0.1: HTTPS is on port ${input.tls.port}.`;
    notes.push(
      `http://${input.host}:${input.port} is not encrypted: a token sent to it crosses the network in clear text unless a VPN carries it. ${remedy}`,
    );
  }
  if (input.peers === 'any') {
    notes.push('FAUVE_PEERS=any: a peer from the public internet can connect.');
  }
  if (input.networks.entries.length > 0) {
    notes.push(`private networks: ${input.networks.entries.join(', ')}`);
  }
  return notes;
}
