import { describe, expect, it } from 'vitest';
import { mcpAllowActions } from './mcp-allow.js';

describe('mcp allow rules', () => {
  it('keeps an old mcp_call rule on the legacy server only', () => {
    expect(mcpAllowActions('mcp:echo.echo', 'echo')).toEqual(['mcp:echo.echo', 'mcp_call']);
    expect(mcpAllowActions('mcp:pi.echo', 'echo')).toEqual(['mcp:pi.echo']);
    expect(mcpAllowActions('mcp:echo.echo', null)).toEqual(['mcp:echo.echo']);
    expect(mcpAllowActions('write_file', 'echo')).toEqual(['write_file']);
  });
});
