import {
  activateConnection,
  connectionNameFromUrl,
  emptyBook,
  insertConnection,
  migrateLegacy,
  needsConnectPrompt,
  normalizeName,
  normalizeUrl,
  parseBook,
  removeConnection,
  serializeBook,
  updateConnection,
} from '@/connection/connection-book';

const loopId = '01234567-89ab-4cde-8fab-0123456789ab';
const cabinId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

describe('connection book', () => {
  it('drops a token field and any unsafe id', () => {
    const book = parseBook(
      JSON.stringify({
        activeId: loopId,
        connections: [
          { id: loopId, name: 'Loop', url: 'http://127.0.0.1:4937', token: 'should-not-stick' },
          { id: '../secret', name: 'Bad', url: 'http://127.0.0.1:9' },
          { id: loopId, name: 'Again', url: 'http://127.0.0.1:10' },
        ],
      }),
    );
    expect(book.connections).toEqual([{ id: loopId, name: 'Loop', url: 'http://127.0.0.1:4937' }]);
    expect(serializeBook(book)).not.toContain('should-not-stick');
  });

  it('names a server from its host and limits the fields', () => {
    expect(connectionNameFromUrl('https://mini.tailnet.ts.net/fauve')).toBe('mini.tailnet.ts.net');
    expect(connectionNameFromUrl('not a url')).toBe('Gateway');
    expect(normalizeUrl(`http://example.test/${'a'.repeat(400)}`).length).toBe(300);
    expect(normalizeName(` ${'n'.repeat(50)} `, 'http://127.0.0.1:4937')).toBe('n'.repeat(40));
    expect(normalizeName('  ', 'https://cabin.example:4937')).toBe('cabin.example:4937');
  });

  it('migrates one legacy connection and leaves an existing book in place', () => {
    const fresh = migrateLegacy(
      emptyBook(),
      ' https://mini.tailnet.ts.net ',
      ' legacy-secret ',
      loopId,
    );
    expect(fresh.book).toEqual({
      activeId: loopId,
      connections: [
        { id: loopId, name: 'mini.tailnet.ts.net', url: 'https://mini.tailnet.ts.net' },
      ],
    });
    expect(fresh.imported).toEqual({ id: loopId, secret: 'legacy-secret' });
    expect(fresh.clearUrl).toBe(true);
    expect(fresh.clearToken).toBe(true);

    const existing = migrateLegacy(fresh.book, 'http://127.0.0.1:9', 'other-secret', cabinId);
    expect(existing.book.connections.length).toBe(1);
    expect(existing.imported).toEqual({ id: loopId, secret: 'other-secret' });
    expect(existing.clearUrl).toBe(false);

    const untouched = migrateLegacy(emptyBook(), null, null, cabinId);
    expect(untouched.book.connections).toEqual([]);
    expect(untouched.imported).toBeNull();
    expect(untouched.clearToken).toBe(false);
  });

  it('adds, edits, switches, and removes servers', () => {
    const loop = { id: loopId, name: 'Loop', url: 'http://127.0.0.1:4937' };
    const cabin = { id: cabinId, name: 'Cabin', url: 'https://cabin.example:4937' };
    const added = insertConnection(insertConnection(emptyBook(), loop), cabin);
    expect(added.activeId).toBe(loopId);
    const switched = activateConnection(added, cabinId);
    expect(switched.activeId).toBe(cabinId);
    const edited = updateConnection(switched, { ...cabin, name: 'Den' });
    expect(edited.connections[1]?.name).toBe('Den');
    const removed = removeConnection(edited, cabinId);
    expect(removed).toEqual({ activeId: loopId, connections: [loop] });
    expect(removeConnection(removed, loopId)).toEqual(emptyBook());
  });

  it('asks for a connection when nothing is saved or the active server failed', () => {
    expect(needsConnectPrompt(0, null)).toBe(true);
    expect(needsConnectPrompt(1, null)).toBe(false);
    expect(needsConnectPrompt(1, 'Connected to http://127.0.0.1:4937 (0 agents)')).toBe(false);
    expect(needsConnectPrompt(1, 'Gateway unavailable')).toBe(true);
  });
});
