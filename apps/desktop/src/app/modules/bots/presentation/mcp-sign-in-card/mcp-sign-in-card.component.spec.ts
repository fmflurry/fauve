import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { McpServerView } from '@fauve/shared';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import {
  McpSignInCard,
  mcpSignInNames,
} from '@/modules/bots/presentation/mcp-sign-in-card/mcp-sign-in-card.component';

const botId = '11111111-1111-4111-8111-111111111111';
const executor = (signedIn: boolean): McpServerView => ({
  name: 'executor',
  type: 'http',
  url: 'https://mcp.executor.sh/mcp',
  headerNames: [],
  oauthClient: null,
  signedIn,
  signInError: null,
});

function render(server: McpServerView) {
  const facade = {
    signIn: signal(null),
    error: signal<string | null>(null),
    findMcpServer: vi.fn(() => of({ scope: botId, server })),
    signInMcpServer: vi.fn(),
  };
  TestBed.configureTestingModule({ providers: [{ provide: ContextEditFacade, useValue: facade }] });
  const fixture = TestBed.createComponent(McpSignInCard);
  fixture.componentRef.setInput('botId', botId);
  fixture.componentRef.setInput('name', 'executor');
  fixture.detectChanges();
  return { fixture, facade, host: fixture.nativeElement as HTMLElement };
}

describe('mcpSignInNames', () => {
  it('reads each server the agent says needs a sign-in, once', () => {
    const reply =
      '> **MCP server "fauve-executor" needs authentication:** Its tools are unavailable.';
    expect(mcpSignInNames([reply, reply, 'MCP server "fauve-gh" needs authentication'])).toEqual([
      'executor',
      'gh',
    ]);
    expect(mcpSignInNames(['MCP server "executor" needs authentication', 'hello'])).toEqual([]);
  });
});

describe('McpSignInCard', () => {
  it('offers Sign in while the server is not signed in, and starts it at once', () => {
    const { fixture, facade, host } = render(executor(false));
    expect(host.hidden).toBe(false);
    const button = host.querySelector<HTMLButtonElement>('button.primary');
    button?.click();
    fixture.detectChanges();
    expect(facade.signInMcpServer).toHaveBeenCalledWith(botId, 'executor', expect.any(Function));
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Starting the sign-in');
    expect(button?.disabled).toBe(true);
  });

  it('hides once the server is signed in', () => {
    const { host } = render(executor(true));
    expect(host.hidden).toBe(true);
  });
});
