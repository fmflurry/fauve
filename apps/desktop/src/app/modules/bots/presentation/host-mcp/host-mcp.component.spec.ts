import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { HostMcpStatus } from '@fauve/shared';
import { describe, expect, it, vi } from 'vitest';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';
import { HostMcpPanel } from '@/modules/bots/presentation/host-mcp/host-mcp.component';

const echo: HostMcpStatus = {
  name: 'echo',
  transport: 'stdio',
  target: 'node',
  state: 'up',
  detail: '',
  source: 'env',
  tokenEnv: null,
};

const pi: HostMcpStatus = {
  name: 'pi',
  transport: 'http',
  target: 'http://pi.tailnet.ts.net:8080/mcp',
  state: 'down',
  detail: 'Unreachable',
  source: 'settings',
  tokenEnv: 'FAUVE_MCP_TOKEN_PI',
};

function render(servers: HostMcpStatus[]) {
  const facade = {
    servers: signal(servers),
    loading: signal(false),
    saving: signal(false),
    loaded: signal(true),
    error: signal<string | null>(null),
    load: vi.fn(),
    save: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [HostMcpPanel],
    providers: [{ provide: HostMcpFacade, useValue: facade }],
  });
  const fixture = TestBed.createComponent(HostMcpPanel);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('host MCP sidebar', () => {
  it('stays quiet when no server is configured', () => {
    const host = render([]);
    expect(host.querySelector('section')).toBeNull();
    expect(host.textContent?.trim()).toBe('');
  });

  it('draws one status dot per server', () => {
    const host = render([echo, pi]);
    const rows = [...host.querySelectorAll('li')];
    expect(rows.map((row) => row.querySelector('.name')?.textContent)).toEqual(['echo', 'pi']);
    expect(rows[0]?.querySelector('.dot')?.classList.contains('up')).toBe(true);
    expect(rows[1]?.querySelector('.dot')?.classList.contains('up')).toBe(false);
    expect(rows[0]?.textContent).toContain('echo is up');
    expect(rows[1]?.textContent).toContain('pi is down: Unreachable');
    expect(host.textContent).not.toContain('FAUVE_MCP_TOKEN_PI');
  });
});
