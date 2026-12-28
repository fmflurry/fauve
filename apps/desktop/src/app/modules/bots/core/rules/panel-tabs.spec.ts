import type { BotContextView } from '@/modules/bots/core/ports/bot-context.port';
import { golemMenu, isPanelTab, panelTabOptions } from './panel-tabs';

const context: BotContextView = {
  memory: '3 memories',
  skills: 'greet, no_emoji',
  mcp: 'No MCP servers',
  browserPhase: 'closed',
  workspace: 'No workspace files',
  routines: [],
};

describe('golemMenu', () => {
  it('offers only the browser and the settings when no tab is open', () => {
    const menu = golemMenu(context, []);
    expect(menu.tabs).toEqual([]);
    expect(menu.browser).toEqual({ id: 'browser', label: 'Browser control', summary: 'Closed' });
    expect(menu.settings.id).toBe('golem');
    expect(menu.settings.label).toBe('Settings');
  });

  it('lists the open tabs in the order they were opened, with what each holds', () => {
    const menu = golemMenu(context, ['mcp', 'memory']);
    expect(menu.tabs).toEqual([
      { id: 'mcp', label: 'MCP', summary: 'No MCP servers' },
      { id: 'memory', label: 'Memory', summary: '3 memories' },
    ]);
  });

  it('keeps the browser out of the open tabs, where it would show twice', () => {
    const menu = golemMenu({ ...context, browserPhase: 'taken_over' }, ['browser', 'skills']);
    expect(menu.tabs.map((tab) => tab.id)).toEqual(['skills']);
    expect(menu.browser.summary).toBe('Taken over');
  });

  it('says the browser is signing in on the host', () => {
    expect(golemMenu({ ...context, browserPhase: 'signing_in' }, []).browser.summary).toBe(
      'Signing in on the host',
    );
  });

  it('describes the settings row by what it holds, since approval cards live in the chat', () => {
    expect(golemMenu(context, []).settings.summary).toBe('Name, model, and every part');
  });
});

describe('panel tabs', () => {
  it('has no Approvals part', () => {
    expect(panelTabOptions.map((option) => option.id)).not.toContain('approvals');
    expect(isPanelTab('approvals')).toBe(false);
  });
});
