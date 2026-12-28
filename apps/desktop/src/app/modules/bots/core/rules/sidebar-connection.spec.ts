import {
  serverDisplayName,
  serverInitials,
  sidebarConnection,
} from '@/modules/bots/core/rules/sidebar-connection';

describe('serverInitials', () => {
  it('takes the first letter of the first two words, upper-cased', () => {
    expect(serverInitials('MainMac')).toBe('M');
    expect(serverInitials('mac mini')).toBe('MM');
    expect(serverInitials('Mac mini du salon')).toBe('MM');
    expect(serverInitials('home-lab.local')).toBe('HL');
    expect(serverInitials('Écurie')).toBe('É');
  });

  it('keeps a whole letter: its accent when decomposed, and both halves of a surrogate pair', () => {
    expect(serverInitials('Écurie neuve'.normalize('NFD'))).toBe('ÉN');
    expect(serverInitials('𝒜telier')).toBe('𝒜');
  });

  it('gives none for a name with no word that starts with a letter, such as an address', () => {
    expect(serverInitials('127.0.0.1:4937')).toBe('');
    expect(serverInitials('   ')).toBe('');
  });

  it('skips the words that start with a digit', () => {
    expect(serverInitials('192.168.1.20 lab')).toBe('L');
  });
});

describe('sidebarConnection', () => {
  it('marks a successful list as connected and keeps the server name', () => {
    expect(sidebarConnection('Loop', 'Connected to http://127.0.0.1:4937 (1 golems)')).toEqual({
      name: 'Loop',
      state: 'connected',
      saved: true,
    });
  });

  it('marks a missing status as still checking and a failed status as unavailable', () => {
    expect(sidebarConnection('Cabin', null)).toEqual({
      name: 'Cabin',
      state: 'checking',
      saved: true,
    });
    expect(sidebarConnection('Cabin', 'Gateway unavailable')).toEqual({
      name: 'Cabin',
      state: 'unavailable',
      saved: true,
    });
  });

  it('uses Gateway when the saved name is blank and stays unsaved without a server', () => {
    expect(sidebarConnection('  ', 'Connected to http://127.0.0.1:4937 (0 golems)')).toEqual({
      name: 'Gateway',
      state: 'connected',
      saved: true,
    });
    expect(sidebarConnection(null, null)).toEqual({
      name: 'Gateway',
      state: 'checking',
      saved: false,
    });
  });

  it("shows the server's own display name over the address saved on this device", () => {
    expect(
      sidebarConnection(
        'mini.tailnet.ts.net',
        'Connected to https://mini.tailnet.ts.net (2 golems)',
        '  Mac mini  ',
      ),
    ).toEqual({ name: 'Mac mini', state: 'connected', saved: true });
    expect(sidebarConnection('mini.tailnet.ts.net', null, '   ')).toEqual({
      name: 'mini.tailnet.ts.net',
      state: 'checking',
      saved: true,
    });
  });
});

describe('serverDisplayName', () => {
  it("prefers the server's own name and falls back to the saved name only when it has none", () => {
    expect(serverDisplayName('Mac mini', 'mini.tailnet.ts.net')).toBe('Mac mini');
    expect(serverDisplayName(' Mac mini ', 'mini.tailnet.ts.net')).toBe('Mac mini');
    expect(serverDisplayName(null, 'mini.tailnet.ts.net')).toBe('mini.tailnet.ts.net');
    expect(serverDisplayName('  ', ' mini.tailnet.ts.net ')).toBe('mini.tailnet.ts.net');
  });
});
