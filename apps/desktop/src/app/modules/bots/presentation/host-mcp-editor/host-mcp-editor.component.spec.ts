import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { HostMcpHttpServer, HostMcpStatus } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';
import { HostMcpEditor } from '@/modules/bots/presentation/host-mcp-editor/host-mcp-editor.component';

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
  state: 'up',
  detail: '',
  source: 'settings',
  tokenEnv: 'FAUVE_MCP_TOKEN_PI',
};

class FakeFacade {
  readonly servers = signal<HostMcpStatus[]>([echo, pi]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly loaded = signal(true);
  readonly error = signal<string | null>(null);
  saved: HostMcpHttpServer[] | null = null;
  loads = 0;

  load(): void {
    this.loads += 1;
  }

  save(servers: readonly HostMcpHttpServer[], done: (message: string | null) => void): void {
    this.saved = [...servers];
    done(null);
  }
}

describe('private network MCP editor', () => {
  it('locks an environment server and saves an HTTP server without a token value', () => {
    const facade = new FakeFacade();
    TestBed.configureTestingModule({
      imports: [HostMcpEditor],
      providers: [{ provide: HostMcpFacade, useValue: facade }],
    });
    const fixture = TestBed.createComponent(HostMcpEditor);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('echo · node · set in the gateway environment');
    expect(host.querySelector('h4')?.textContent).toBe('Private network MCP');
    expect(host.querySelector('section')?.getAttribute('aria-label')).toBe('Private network MCP');
    expect(host.querySelector('code')?.textContent).toBe('FAUVE_PRIVATE_NETWORKS');
    expect(
      [...host.querySelectorAll('button')].map((button) => button.textContent?.trim()),
    ).toEqual(['Remove', 'Add an MCP server', 'Save MCP servers']);
    const inputs = [...host.querySelectorAll('input')].map((input) => input.value);
    expect(inputs).toEqual(['pi', 'http://pi.tailnet.ts.net:8080/mcp', 'FAUVE_MCP_TOKEN_PI']);

    const name = host.querySelectorAll('input')[0] as HTMLInputElement;
    name.value = 'nas';
    name.dispatchEvent(new Event('input'));
    const secret = host.querySelectorAll('input')[2] as HTMLInputElement;
    secret.value = '';
    secret.dispatchEvent(new Event('input'));
    [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Save'))
      ?.click();
    fixture.detectChanges();

    expect(facade.saved).toEqual([
      {
        name: 'nas',
        transport: 'http',
        url: 'http://pi.tailnet.ts.net:8080/mcp',
        tokenEnv: null,
      },
    ]);
    expect(JSON.stringify(facade.saved)).not.toContain('secret');
  });

  it('does not save until the stored list has loaded', () => {
    const facade = new FakeFacade();
    facade.loaded.set(false);
    facade.servers.set([]);
    TestBed.configureTestingModule({
      imports: [HostMcpEditor],
      providers: [{ provide: HostMcpFacade, useValue: facade }],
    });
    const fixture = TestBed.createComponent(HostMcpEditor);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const save = [...host.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save'),
    ) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    save.click();
    fixture.componentInstance.save();
    expect(facade.saved).toBeNull();
  });
});
