import { effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import {
  ContextEditFacade,
  memoryEntries,
} from '@/modules/bots/application/facades/context-edit.facade';
import { EditContextUseCase } from '@/modules/bots/application/use-cases/edit-context.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import {
  ContextEditPort,
  type MemoryScope,
  type MemoryText,
} from '@/modules/bots/core/ports/context-edit.port';

const nimbus = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const pebble = '11111111-2222-4333-8444-555555555555';

function setup(port: Partial<ContextEditPort>): { facade: ContextEditFacade; refreshed: string[] } {
  const refreshed: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      ContextEditFacade,
      EditContextUseCase,
      { provide: ContextEditPort, useValue: port },
      { provide: BotsFacade, useValue: { refreshContext: (id: string) => refreshed.push(id) } },
    ],
  });
  return { facade: TestBed.inject(ContextEditFacade), refreshed };
}

describe('ContextEditFacade', () => {
  it('asks macOS after the Apple apps save even when an MCP list reload starts meanwhile', () => {
    const save = new Subject<void>();
    const asked: string[] = [];
    const { facade } = setup({
      connectAppleApps: () => {
        asked.push('connect');
        return save;
      },
      mcpServers: (scope: string) =>
        of(scope === nimbus ? [{ name: 'fetch', command: 'uvx', args: [] }] : []),
      appleAppsAccess: () => {
        asked.push('ask');
        return of({ apps: [{ app: 'Notes', access: 'granted' as const }] });
      },
      appleAppsStatus: () =>
        of({
          connected: true,
          macHost: true,
          hostDevice: true,
          access: { apps: [{ app: 'Notes', access: 'granted' as const }] },
          lastCheckedAt: '2026-11-14T10:00:00.000Z',
        }),
      connectors: () => of({ hostDevice: true, connectors: [] }),
    });
    facade.connectAppleApps();
    expect(facade.appleAsking()).toBe(true);
    facade.loadMcpServers(nimbus);
    save.complete();
    expect(asked).toEqual(['connect', 'ask']);
    expect(facade.mcpServers()).toEqual([{ name: 'fetch', command: 'uvx', args: [] }]);
    expect(facade.appleAsking()).toBe(false);
    expect(facade.appleAccess()).toEqual([{ app: 'Notes', access: 'granted' }]);
  });

  it('clears the asking state when the Apple apps save fails', () => {
    const { facade } = setup({
      connectAppleApps: () => throwError(() => new Error('limit')),
    });
    facade.connectAppleApps();
    expect(facade.appleAsking()).toBe(false);
    expect(facade.error()).toBe('limit');
  });

  it('reads one memory per line and saves edits as single lines from the loaded version', () => {
    expect(memoryEntries('Wife: Sophie\n\n  Son: Max  \n')).toEqual(['Wife: Sophie', 'Son: Max']);
    const saved: MemoryText[] = [];
    const { facade, refreshed } = setup({
      memory: () => of({ text: 'Wife: Sophie\nSon: Max', updatedAt: '2026-11-08T10:00:00.000Z' }),
      saveMemory: (_scope: MemoryScope, memory: MemoryText) => {
        saved.push(memory);
        return of({ text: memory.text, updatedAt: '2026-11-08T10:05:00.000Z' });
      },
    });
    facade.loadMemory({ kind: 'bot', botId: nimbus });
    expect(facade.memories()).toEqual(['Wife: Sophie', 'Son: Max']);
    facade.saveMemories(
      { kind: 'bot', botId: nimbus },
      ['Wife: Sophie\nborn 1990', '  ', 'Son: Max'],
      nimbus,
    );
    expect(saved).toEqual([
      { text: 'Wife: Sophie born 1990\nSon: Max', updatedAt: '2026-11-08T10:00:00.000Z' },
    ]);
    expect(facade.memories()).toEqual(['Wife: Sophie born 1990', 'Son: Max']);
    expect(refreshed).toEqual([nimbus]);
  });

  it('reloads and says so when the bot changed its memory since the view opened', () => {
    let loads = 0;
    const { facade } = setup({
      memory: () => {
        loads += 1;
        return of({
          text: loads === 1 ? 'a' : 'a\nb',
          updatedAt: `2026-11-08T10:0${loads}:00.000Z`,
        });
      },
      saveMemory: () =>
        throwError(
          () => new GatewayRequestError('memory_changed', 'Memory changed since it was opened'),
        ),
    });
    facade.loadMemory({ kind: 'bot', botId: nimbus });
    facade.saveMemories({ kind: 'bot', botId: nimbus }, [], nimbus);
    expect(facade.memories()).toEqual(['a', 'b']);
    expect(facade.error()).toBe(
      'The agent changed its memory meanwhile, so it was reloaded. Edit again.',
    );
    facade.saveMemories({ kind: 'shared' }, [], null);
    expect(facade.error()).toBe(
      'An agent changed the shared memory meanwhile, so it was reloaded. Edit again.',
    );
  });

  it('reads shared memory with the memory of a golem that hears it, and edits each alone', () => {
    const saved: [string, MemoryText][] = [];
    const { facade } = setup({
      memory: (scope: MemoryScope) =>
        of(
          scope.kind === 'shared'
            ? { text: 'Cousin: Max', updatedAt: '2026-11-08T09:00:00.000Z' }
            : { text: 'Port 4937', updatedAt: null, readsSharedMemory: true },
        ),
      saveMemory: (scope: MemoryScope, memory: MemoryText) => {
        saved.push([scope.kind, memory]);
        return of({ text: memory.text, updatedAt: '2026-11-08T10:05:00.000Z' });
      },
    });
    expect(facade.memoryLoaded()).toBe(false);
    facade.loadMemory({ kind: 'bot', botId: nimbus });
    expect(facade.memoryLoaded()).toBe(true);
    expect(facade.memories()).toEqual(['Port 4937']);
    expect(facade.readsSharedMemory()).toBe(true);
    expect(facade.sharedMemories()).toEqual(['Cousin: Max']);
    facade.saveMemories({ kind: 'shared' }, ['Cousin: Max', 'Lives in Lyon'], nimbus);
    facade.saveMemories({ kind: 'bot', botId: nimbus }, [], nimbus);
    expect(saved).toEqual([
      ['shared', { text: 'Cousin: Max\nLives in Lyon', updatedAt: '2026-11-08T09:00:00.000Z' }],
      ['bot', { text: '', updatedAt: null }],
    ]);
    expect(facade.memories()).toEqual([]);
    expect(facade.sharedMemories()).toEqual(['Cousin: Max', 'Lives in Lyon']);
  });

  it('never asks for shared memory on behalf of a golem that does not hear it', () => {
    const asked: string[] = [];
    const { facade } = setup({
      memory: (scope: MemoryScope) => {
        asked.push(scope.kind);
        return of({ text: 'a', updatedAt: null, readsSharedMemory: false });
      },
    });
    facade.loadMemory({ kind: 'bot', botId: nimbus });
    expect(asked).toEqual(['bot']);
    expect(facade.readsSharedMemory()).toBe(false);
    expect(facade.sharedMemories()).toEqual([]);
  });

  it('forgets that the last golem heard shared memory when the next one does not', () => {
    const { facade } = setup({
      memory: (scope: MemoryScope) =>
        of({
          text: 'a',
          updatedAt: null,
          readsSharedMemory: scope.kind === 'bot' && scope.botId === nimbus,
        }),
    });
    facade.loadMemory({ kind: 'bot', botId: nimbus });
    expect(facade.readsSharedMemory()).toBe(true);
    facade.loadMemory({ kind: 'bot', botId: pebble });
    expect(facade.readsSharedMemory()).toBe(false);
  });

  it.each(['bot', 'shared'] as const)(
    'reads only the %s memory again after a conflict on it, and shows both meanwhile',
    (kind) => {
      const asked: string[] = [];
      let answer = (scope: MemoryScope) =>
        of({ text: scope.kind, updatedAt: null, readsSharedMemory: true });
      const { facade } = setup({
        memory: (scope: MemoryScope) => {
          asked.push(scope.kind);
          return answer(scope);
        },
        saveMemory: () =>
          throwError(
            () => new GatewayRequestError('memory_changed', 'Memory changed since it was opened'),
          ),
      });
      facade.loadMemory({ kind: 'bot', botId: nimbus });
      const again = new Subject<{
        text: string;
        updatedAt: string | null;
        readsSharedMemory: boolean;
      }>();
      answer = () => again.asObservable() as ReturnType<typeof answer>;
      asked.length = 0;
      facade.saveMemories(kind === 'bot' ? { kind, botId: nimbus } : { kind }, [], nimbus);
      expect(asked).toEqual([kind]);
      expect([facade.memories(), facade.sharedMemories()]).toEqual([['bot'], ['shared']]);
      again.next({ text: 'newer', updatedAt: null, readsSharedMemory: true });
      again.complete();
      expect([facade.memories(), facade.sharedMemories()]).toEqual(
        kind === 'bot' ? [['newer'], ['shared']] : [['bot'], ['newer']],
      );
      expect(facade.error()).toContain('Edit again.');
    },
  );

  it('keeps a newer shared memory save over a slower load of both memories', () => {
    const slow = new Subject<MemoryText>();
    const { facade } = setup({
      memory: (scope: MemoryScope) =>
        scope.kind === 'shared'
          ? slow
          : of({ text: 'a', updatedAt: null, readsSharedMemory: true }),
      saveMemory: (_scope: MemoryScope, memory: MemoryText) =>
        of({ text: memory.text, updatedAt: '2026-11-08T10:05:00.000Z' }),
    });
    facade.loadMemory({ kind: 'bot', botId: nimbus });
    facade.saveMemories({ kind: 'shared' }, ['new'], nimbus);
    slow.next({ text: 'old', updatedAt: null });
    slow.complete();
    expect(facade.memories()).toEqual(['a']);
    expect(facade.sharedMemories()).toEqual(['new']);
  });

  it("drops a slower reply, so another bot's memory never lands in the open view", () => {
    const replies: Record<string, Subject<MemoryText>> = {
      [nimbus]: new Subject<MemoryText>(),
      [pebble]: new Subject<MemoryText>(),
    };
    const { facade } = setup({
      memory: (scope: MemoryScope) =>
        replies[scope.kind === 'bot' ? scope.botId : '']!.asObservable(),
    });
    facade.loadMemory({ kind: 'bot', botId: nimbus });
    facade.loadMemory({ kind: 'bot', botId: pebble });
    replies[pebble]!.next({ text: 'Pebble fact', updatedAt: null });
    replies[pebble]!.complete();
    replies[nimbus]!.next({ text: 'Nimbus fact', updatedAt: null });
    replies[nimbus]!.complete();
    expect(facade.memories()).toEqual(['Pebble fact']);
  });

  it('switches a server MCP server for one bot at once, and moves it back on a refusal', () => {
    const replies = [new Subject<void>(), new Subject<void>()];
    const asked: [string, string, boolean][] = [];
    const { facade, refreshed } = setup({
      sharedMcpAccess: () => of([{ name: 'mail', enabled: true }]),
      setSharedMcpEnabled: (botId: string, name: string, enabled: boolean) => {
        asked.push([botId, name, enabled]);
        return replies[asked.length - 1] ?? of(undefined);
      },
    });
    facade.loadSharedMcp(nimbus);
    expect(facade.sharedMcp()).toEqual([{ name: 'mail', enabled: true }]);

    facade.setSharedMcpEnabled(nimbus, 'mail', false);
    expect(facade.sharedMcp()).toEqual([{ name: 'mail', enabled: false }]);
    expect(facade.sharedMcpSaving()).toEqual(['mail']);
    replies[0]?.complete();
    expect(facade.sharedMcpSaving()).toEqual([]);
    expect(refreshed).toEqual([nimbus]);

    facade.setSharedMcpEnabled(nimbus, 'mail', true);
    replies[1]?.error(new GatewayRequestError('not_found', 'MCP server not found'));
    expect(facade.sharedMcp()).toEqual([{ name: 'mail', enabled: false }]);
    expect(facade.error()).toBe('MCP server not found');
    expect(asked).toEqual([
      [nimbus, 'mail', false],
      [nimbus, 'mail', true],
    ]);
  });

  it('saves a server-wide MCP server without refreshing any bot', () => {
    const saved: string[] = [];
    const { facade, refreshed } = setup({
      mcpServers: () => of([]),
      saveMcpServer: (botId: string) => {
        saved.push(botId);
        return of(undefined);
      },
    });
    facade.saveMcpServer('shared', { name: 'mail', command: 'uvx', args: [] });
    expect(saved).toEqual(['shared']);
    expect(refreshed).toEqual([]);
  });

  it('deletes several files one after another, then lists what is left', () => {
    let stored = ['a.png', 'b.md', 'c.html'];
    const deleted: string[] = [];
    const { facade, refreshed } = setup({
      files: () => of({ files: stored.map((path) => ({ path, bytes: 1 })), truncated: false }),
      deleteFile: (_scope, path: string) => {
        deleted.push(path);
        stored = stored.filter((entry) => entry !== path);
        return of(undefined);
      },
    });
    const scope = { kind: 'workspace' as const, botId: nimbus };
    facade.loadFiles(scope);
    facade.deleteFiles(scope, ['a.png', 'c.html']);
    expect(deleted).toEqual(['a.png', 'c.html']);
    expect(facade.files()).toEqual([{ path: 'b.md', bytes: 1 }]);
    expect(facade.deletingIn(scope)).toBe(false);
    expect(facade.error()).toBeNull();
    expect(refreshed).toEqual([nimbus]);
  });

  it('says when the gateway cut the list at its cap', () => {
    const { facade } = setup({
      files: () => of({ files: [{ path: 'a.md', bytes: 1 }], truncated: true }),
    });
    const scope = { kind: 'shared' as const };
    facade.loadFiles(scope);
    expect(facade.files()).toEqual([{ path: 'a.md', bytes: 1 }]);
    expect(facade.filesTruncated()).toBe(true);
  });

  it('counts a file already gone as deleted, keeps going past a refusal, and says how many failed', () => {
    let stored = ['a.png', 'b.md', 'c.html'];
    const { facade } = setup({
      files: () => of({ files: stored.map((path) => ({ path, bytes: 1 })), truncated: false }),
      deleteFile: (_scope, path: string) => {
        if (path === 'a.png') {
          stored = stored.filter((entry) => entry !== path);
          return throwError(() => new GatewayRequestError('file_not_found', 'File not found'));
        }
        if (path === 'b.md') {
          return throwError(() => new GatewayRequestError('invalid_path', 'Path is invalid'));
        }
        stored = stored.filter((entry) => entry !== path);
        return of(undefined);
      },
    });
    const scope = { kind: 'shared' as const };
    facade.loadFiles(scope);
    facade.deleteFiles(scope, ['a.png', 'b.md', 'c.html']);
    expect(facade.files()).toEqual([{ path: 'b.md', bytes: 1 }]);
    expect(facade.error()).toBe('1 file could not be deleted: b.md');
    expect(facade.deletingIn(scope)).toBe(false);
  });

  it('names at most five files that stayed, and counts the rest', () => {
    const paths = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const { facade } = setup({
      files: () => of({ files: paths.map((path) => ({ path, bytes: 1 })), truncated: false }),
      deleteFile: () => throwError(() => new GatewayRequestError('forbidden', 'Forbidden')),
    });
    const scope = { kind: 'shared' as const };
    facade.loadFiles(scope);
    facade.deleteFiles(scope, paths);
    expect(facade.error()).toBe('7 files could not be deleted: a, b, c, d, e and 2 more');
  });

  it("keeps another golem's list on screen when it opened while the delete ran", () => {
    const held = new Subject<void>();
    const { facade } = setup({
      files: (scope) =>
        of({
          files: [
            { path: scope.kind === 'workspace' ? `${scope.botId}.md` : 'shared.md', bytes: 1 },
          ],
          truncated: false,
        }),
      deleteFile: () => held,
    });
    facade.loadFiles({ kind: 'workspace', botId: nimbus });
    facade.deleteFiles({ kind: 'workspace', botId: nimbus }, [`${nimbus}.md`]);
    facade.loadFiles({ kind: 'workspace', botId: pebble });
    expect(facade.deletingIn({ kind: 'workspace', botId: pebble })).toBe(false);
    held.complete();
    expect(facade.files()).toEqual([{ path: `${pebble}.md`, bytes: 1 }]);
  });

  it('reads the same list again after the delete, even when it was read meanwhile', () => {
    const held = new Subject<void>();
    let stored = ['x.png', 'y.md'];
    const { facade } = setup({
      files: () => of({ files: stored.map((path) => ({ path, bytes: 1 })), truncated: false }),
      deleteFile: () => held,
    });
    const scope = { kind: 'workspace' as const, botId: nimbus };
    facade.loadFiles(scope);
    facade.deleteFiles(scope, ['x.png']);
    facade.loadFiles(scope);
    expect(facade.files().map((file) => file.path)).toEqual(['x.png', 'y.md']);
    stored = ['y.md'];
    held.complete();
    expect(facade.files()).toEqual([{ path: 'y.md', bytes: 1 }]);
  });

  it('keeps the error of a refused delete when the same list was read meanwhile', () => {
    const held = new Subject<void>();
    const { facade } = setup({
      files: () => of({ files: [{ path: 'x.png', bytes: 1 }], truncated: false }),
      deleteFile: () => held,
    });
    const scope = { kind: 'workspace' as const, botId: nimbus };
    facade.loadFiles(scope);
    facade.deleteFiles(scope, ['x.png']);
    facade.loadFiles(scope);
    held.error(new GatewayRequestError('forbidden', 'Forbidden'));
    expect(facade.error()).toBe('1 file could not be deleted: x.png');
  });

  it('says so when the list cannot be read after the delete', () => {
    let reads = 0;
    const { facade } = setup({
      files: () => {
        reads += 1;
        return reads === 1
          ? of({ files: [{ path: 'x.png', bytes: 1 }], truncated: false })
          : throwError(() => new Error('The gateway is unreachable'));
      },
      deleteFile: () => of(undefined),
    });
    const scope = { kind: 'shared' as const };
    facade.loadFiles(scope);
    facade.deleteFiles(scope, ['x.png']);
    expect(facade.error()).toBe('The gateway is unreachable');
  });

  it('holds the delete state until the last file answers', () => {
    const first = new Subject<void>();
    const second = new Subject<void>();
    const { facade } = setup({
      files: () => of({ files: [], truncated: false }),
      deleteFile: (_scope, path: string) => (path === 'a.png' ? first : second),
    });
    const scope = { kind: 'shared' as const };
    facade.deleteFiles(scope, ['a.png', 'b.png']);
    expect(facade.deletingIn(scope)).toBe(true);
    first.complete();
    expect(facade.deletingIn(scope)).toBe(true);
    second.complete();
    expect(facade.deletingIn(scope)).toBe(false);
  });

  it('loads from an effect without the effect running again on what the load wrote', () => {
    let reads = 0;
    const { facade } = setup({
      memory: () => {
        reads += 1;
        return of({ text: 'a\nb', updatedAt: '2026-11-30T10:00:00.000Z' });
      },
    });
    TestBed.runInInjectionContext(() => effect(() => facade.loadMemory({ kind: 'shared' })));

    TestBed.tick();

    expect(reads).toBe(1);
    expect(facade.sharedMemories()).toEqual(['a', 'b']);
    expect(facade.store.get('SHARED_MEMORIES')().status).toBeUndefined();
  });
});
