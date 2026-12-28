import { describe, expect, it } from 'vitest';
import { exposureNotes } from './exposure.js';
import { noPrivateNetworks, readPrivateNetworks } from './private-networks.js';

const quiet = {
  host: '127.0.0.1',
  port: 4937,
  tls: null,
  peers: 'private' as const,
  networks: noPrivateNetworks,
};

describe('exposure notes', () => {
  it('says nothing for loopback or a tailnet address', () => {
    expect(exposureNotes(quiet)).toEqual([]);
    expect(exposureNotes({ ...quiet, host: '::1' })).toEqual([]);
    expect(exposureNotes({ ...quiet, host: 'localhost' })).toEqual([]);
    expect(exposureNotes({ ...quiet, host: '100.64.0.8' })).toEqual([]);
  });

  it('warns that a plain listener off loopback sends tokens in clear text', () => {
    expect(exposureNotes({ ...quiet, host: '0.0.0.0' })).toEqual([
      'http://0.0.0.0:4937 is not encrypted: a token sent to it crosses the network in clear text unless a VPN carries it. Keep FAUVE_HOST on 127.0.0.1 and set FAUVE_TLS_CERT and FAUVE_TLS_KEY to serve HTTPS.',
    ]);
    expect(
      exposureNotes({ ...quiet, host: '192.168.1.10', tls: { host: '0.0.0.0', port: 4938 } }),
    ).toEqual([
      'http://192.168.1.10:4937 is not encrypted: a token sent to it crosses the network in clear text unless a VPN carries it. Keep FAUVE_HOST on 127.0.0.1: HTTPS is on port 4938.',
    ]);
  });

  it('says when public peers are accepted and which networks the host listed', () => {
    expect(exposureNotes({ ...quiet, peers: 'any' })).toEqual([
      'FAUVE_PEERS=any: a peer from the public internet can connect.',
    ]);
    expect(
      exposureNotes({
        ...quiet,
        networks: readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24, fd00::/8' }),
      }),
    ).toEqual(['private networks: 192.168.1.0/24, fd00::/8']);
  });
});
