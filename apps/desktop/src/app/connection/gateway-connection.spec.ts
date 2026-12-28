import { TestBed } from '@angular/core/testing';
import { outboxKey } from '@/core/rules/outbox-key.rule';
import { GatewayConnection } from '@/connection/gateway-connection';
import { SECRET_STORE, type SecretStore } from '@/connection/secret-store';

const loopId = '01234567-89ab-4cde-8fab-0123456789ab';

describe('GatewayConnection', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('migrates a legacy connection and removes the plaintext token', async () => {
    localStorage.setItem('fauve.gatewayUrl', 'https://mini.tailnet.ts.net');
    localStorage.setItem('fauve.gatewayToken', 'legacy-secret');
    const connection = TestBed.inject(GatewayConnection);

    await connection.prepare();

    expect(connection.connections()).toEqual([
      {
        id: connection.activeId(),
        name: 'mini.tailnet.ts.net',
        url: 'https://mini.tailnet.ts.net',
      },
    ]);
    expect(connection.token()).toBe('legacy-secret');
    expect(localStorage.getItem('fauve.gatewayToken')).toBeNull();
    expect(localStorage.getItem('fauve.gatewayUrl')).toBeNull();
    expect(localStorage.getItem('fauve.connections')).not.toContain('legacy-secret');
    await connection.prepare();
    expect(connection.connections().length).toBe(1);
  });

  it('does not invent a saved server when nothing was stored', async () => {
    const connection = TestBed.inject(GatewayConnection);
    await connection.prepare();
    expect(connection.connections()).toEqual([]);
    expect(localStorage.getItem('fauve.gatewayToken')).toBeNull();
  });

  it('keeps tokens out of localStorage while switching servers', async () => {
    const connection = TestBed.inject(GatewayConnection);
    const loop = await connection.addServer('Loop', 'http://127.0.0.1:4937', '');
    const cabin = await connection.addServer('Cabin', 'https://cabin.example:4937', 'cabin-secret');

    expect(connection.activeId()).toBe(loop);
    expect(await connection.activate(cabin)).toBe(true);
    expect(connection.url()).toBe('https://cabin.example:4937');
    expect(connection.token()).toBe('cabin-secret');
    expect(connection.mode()).toBe('client');

    await connection.updateServer(cabin, 'Den', 'https://cabin.example:4937', '', true);
    expect(connection.connections().find((server) => server.id === cabin)?.name).toBe('Den');
    expect(connection.token()).toBe('cabin-secret');
    expect(JSON.stringify(localStorage)).not.toContain('cabin-secret');
    expect(localStorage.getItem('fauve.gatewayToken')).toBeNull();

    expect(await connection.removeServer(cabin)).toBe(true);
    expect(connection.activeId()).toBe(loop);
    expect(connection.token()).toBe('');
    expect(connection.mode()).toBe('host');
  });

  it('forgets a server outbox when its url changes or it is removed', async () => {
    const connection = TestBed.inject(GatewayConnection);
    const loop = await connection.addServer('Loop', 'http://127.0.0.1:4937', '');
    const key = outboxKey(loop);
    localStorage.setItem(key, '[]');
    await connection.updateServer(loop, 'Home', 'http://127.0.0.1:4937', '', true);
    expect(localStorage.getItem(key)).toBe('[]');
    await connection.updateServer(loop, 'Home', 'http://100.64.0.2:4937', '', true);
    expect(localStorage.getItem(key)).toBeNull();
    localStorage.setItem(key, '[]');
    await connection.removeServer(loop);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('discards a token that was written into the saved list', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: loopId,
        connections: [
          { id: loopId, name: 'Loop', url: 'http://127.0.0.1:4937', token: 'should-not-stick' },
        ],
      }),
    );
    const connection = TestBed.inject(GatewayConnection);
    await connection.prepare();
    expect(connection.token()).toBe('');
    expect(localStorage.getItem('fauve.connections')).not.toContain('should-not-stick');
  });

  it('updates the active url without creating a server for an empty book', async () => {
    const connection = TestBed.inject(GatewayConnection);
    connection.save('http://100.64.0.2:4937');
    expect(connection.url()).toBe('http://100.64.0.2:4937');
    expect(connection.connections()).toEqual([]);
    expect(localStorage.getItem('fauve.gatewayUrl')).toBeNull();

    await connection.connect('http://127.0.0.1:4937', 'fresh');
    expect(connection.token()).toBe('fresh');
    expect(connection.connections().length).toBe(1);
    await connection.connect('http://127.0.0.1:4938', '');
    expect(connection.url()).toBe('http://127.0.0.1:4938');
    expect(connection.token()).toBe('fresh');
    expect(JSON.stringify(localStorage)).not.toContain('fresh');
  });
});

class RejectingSecretStore implements SecretStore {
  failSet = false;
  failDelete = false;
  private readonly values = new Map<string, string>();

  async get(account: string): Promise<string> {
    return this.values.get(account) ?? '';
  }

  async set(account: string, secret: string): Promise<void> {
    if (this.failSet) {
      throw new Error('down');
    }
    if (secret.length === 0) {
      this.values.delete(account);
      return;
    }
    this.values.set(account, secret);
  }

  async delete(account: string): Promise<void> {
    if (this.failDelete) {
      throw new Error('down');
    }
    this.values.delete(account);
  }
}

describe('GatewayConnection when the secret store is down', () => {
  let secrets: RejectingSecretStore;

  beforeEach(() => {
    localStorage.clear();
    secrets = new RejectingSecretStore();
    TestBed.configureTestingModule({
      providers: [{ provide: SECRET_STORE, useValue: secrets }],
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('adds a paired gateway without replacing an existing entry and fails closed if the keychain is unavailable', async () => {
    const connection = TestBed.inject(GatewayConnection);
    const original = await connection.addServer(
      'Existing',
      'https://prior.example',
      'existing-secret',
    );
    const url = 'https://gateway.example';
    const token = 'c'.repeat(64);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            device: {
              id: loopId,
              name: 'Mac',
              platform: 'darwin',
              role: 'node',
              createdAt: '2026-12-10T12:00:00.000Z',
              revokedAt: null,
              lastSeenAt: null,
            },
            token,
          },
          { status: 201 },
        ),
      ),
    );
    try {
      secrets.failSet = true;
      await expect(connection.pairNewServer(url, 'ABCD2345')).rejects.toThrow('keychain');
      expect(connection.connections()).toHaveLength(1);
      expect(connection.activeId()).toBe(original);
      secrets.failSet = false;
      await connection.pairNewServer(url, 'ABCD2345');
      expect(connection.connections()).toHaveLength(2);
      expect(connection.url()).toBe(url);
      expect(connection.token()).toBe(token);
      expect(JSON.stringify(localStorage)).not.toContain(token);
      await connection.activate(original);
      expect(connection.token()).toBe('existing-secret');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the legacy token when the keychain write fails', async () => {
    secrets.failSet = true;
    localStorage.setItem('fauve.gatewayUrl', 'https://mini.tailnet.ts.net');
    localStorage.setItem('fauve.gatewayToken', 'legacy-secret');
    const connection = TestBed.inject(GatewayConnection);

    await connection.prepare();

    expect(connection.token()).toBe('legacy-secret');
    expect(connection.keychainError()).toBe('The keychain is unavailable');
    expect(localStorage.getItem('fauve.gatewayToken')).toBe('legacy-secret');
    expect(localStorage.getItem('fauve.gatewayUrl')).toBe('https://mini.tailnet.ts.net');
  });

  it('keeps the server when the keychain delete fails', async () => {
    const connection = TestBed.inject(GatewayConnection);
    const id = await connection.addServer('Loop', 'http://127.0.0.1:4937', 'kept');
    secrets.failDelete = true;

    expect(await connection.removeServer(id)).toBe(false);
    expect(connection.connections().map((server) => server.id)).toEqual([id]);
    expect(connection.token()).toBe('kept');
  });
});

describe('GatewayConnection in the app a gateway serves', () => {
  let marker: HTMLMetaElement;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    marker = document.createElement('meta');
    marker.name = 'fauve-gateway';
    marker.content = 'same-origin';
    document.head.append(marker);
  });

  afterEach(() => {
    marker.remove();
    vi.unstubAllGlobals();
  });

  it('connects back to the host it came from and keeps a typed token for the page only', async () => {
    const connection = TestBed.inject(GatewayConnection);
    await connection.prepare();
    expect(connection.url()).toBe(window.location.origin);
    await connection.connect(connection.url(), 'host-master-token');
    expect(connection.token()).toBe('host-master-token');
    expect(JSON.stringify({ ...localStorage })).not.toContain('host-master-token');
    expect(connection.tokenKept(connection.activeId() ?? '')).toBe(false);
  });

  it('trades a pairing code for a device token', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            device: {
              id: loopId,
              name: 'Phone',
              platform: 'ios',
              role: 'phone',
              createdAt: '2026-11-09T10:00:00.000Z',
              revokedAt: null,
              lastSeenAt: null,
            },
            token: 'a'.repeat(64),
          }),
          { status: 201 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const connection = TestBed.inject(GatewayConnection);
    await connection.pair('https://mini.tailnet.ts.net/', ' abcd2345 ');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://mini.tailnet.ts.net/v1/pairing/redeem',
      expect.objectContaining({ method: 'POST', body: '{"code":"ABCD2345"}' }),
    );
    expect(connection.token()).toBe('a'.repeat(64));
    expect(connection.url()).toBe('https://mini.tailnet.ts.net/');
    const id = connection.activeId() ?? '';
    expect(localStorage.getItem(`fauve.token.${id}`)).toBe('a'.repeat(64));
    expect(connection.tokenKept(id)).toBe(true);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const relaunched = TestBed.inject(GatewayConnection);
    await relaunched.prepare();
    expect(relaunched.token()).toBe('a'.repeat(64));
  });

  it('says when a pairing code is refused', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"error":{"code":"pairing_rejected"}}', { status: 400 })),
    );
    const connection = TestBed.inject(GatewayConnection);
    await expect(connection.pair('https://mini.tailnet.ts.net', 'ABCD2345')).rejects.toThrow(
      'The pairing code was not accepted',
    );
    expect(connection.connections()).toEqual([]);
  });
});
