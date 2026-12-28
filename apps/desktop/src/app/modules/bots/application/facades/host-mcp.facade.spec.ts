import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { HostMcpHttpServer, HostMcpStatus } from '@fauve/shared';
import { Observable, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';
import { HostMcpUseCase } from '@/modules/bots/application/use-cases/host-mcp.use-case';

const status = (name: string): HostMcpStatus => ({
  name,
  transport: 'http',
  target: 'https://mcp.example.com',
  state: 'up',
  detail: '',
  source: 'settings',
  tokenEnv: null,
});

class FakeHostMcp {
  listed: HostMcpStatus[] = [status('docs')];
  failList = false;
  list(): Observable<HostMcpStatus[]> {
    return this.failList ? throwError(() => new Error('Gateway unavailable')) : of(this.listed);
  }
  save(servers: readonly HostMcpHttpServer[]): Observable<HostMcpStatus[]> {
    return of(servers.map((server) => status(server.name)));
  }
}

function setup(): {
  facade: HostMcpFacade;
  hostMcp: FakeHostMcp;
  activeId: ReturnType<typeof signal<string>>;
} {
  const hostMcp = new FakeHostMcp();
  const activeId = signal('home');
  TestBed.configureTestingModule({
    providers: [
      HostMcpFacade,
      { provide: HostMcpUseCase, useValue: hostMcp },
      { provide: GatewayConnection, useValue: { activeId } },
    ],
  });
  return { facade: TestBed.inject(HostMcpFacade), hostMcp, activeId };
}

describe('HostMcpFacade', () => {
  it('reads the servers into its store, and a save shows its answer', () => {
    const { facade } = setup();
    expect(facade.loaded()).toBe(false);

    facade.load();
    expect(facade.loaded()).toBe(true);
    expect(facade.loading()).toBe(false);
    expect(facade.servers().map((entry) => entry.name)).toEqual(['docs']);

    let saved: string | null = 'pending';
    facade.save([{ name: 'tickets', url: 'https://t.example.com' } as HostMcpHttpServer], (m) => {
      saved = m;
    });
    expect(saved).toBeNull();
    expect(facade.servers().map((entry) => entry.name)).toEqual(['tickets']);
  });

  it('keeps the servers when a read fails, and ends the loading flag', () => {
    const { facade, hostMcp } = setup();
    facade.load();
    hostMcp.failList = true;

    facade.load();

    expect(facade.loading()).toBe(false);
    expect(facade.error()).toBe('Gateway unavailable');
    expect(facade.servers()).toHaveLength(1);
    expect(facade.loaded()).toBe(true);
  });

  it('forgets the servers of the server the app left, and reads the new one', () => {
    const { facade, hostMcp, activeId } = setup();
    facade.load();
    hostMcp.listed = [status('work')];

    activeId.set('work');
    TestBed.tick();

    expect(facade.servers().map((entry) => entry.name)).toEqual(['work']);
  });
});
