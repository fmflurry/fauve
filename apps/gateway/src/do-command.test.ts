import { describe, expect, it } from 'vitest';
import { needsDeviceScreenshot, parseDoCommand } from './do-command.js';

describe('do command', () => {
  it('leaves an ordinary chat message alone', () => {
    expect(parseDoCommand('hello fauve')).toEqual({ kind: 'plain' });
    expect(parseDoCommand('please /do write_file hello.txt hi')).toEqual({ kind: 'plain' });
  });

  it('parses a sandbox write and keeps the rest of the line as text', () => {
    expect(parseDoCommand('/do write_file notes/hello.txt hello fauve')).toEqual({
      kind: 'write_file',
      path: 'notes/hello.txt',
      text: 'hello fauve',
      riskLevel: 'high',
      argsSummary: 'write_file notes/hello.txt (11 bytes)',
    });
  });

  it('parses workspace, memory, skill, MCP, and browser actions', () => {
    expect(parseDoCommand('/do workspace_write notes/a.txt hello')).toMatchObject({
      kind: 'workspace_write',
      path: 'notes/a.txt',
      text: 'hello',
      riskLevel: 'high',
    });
    expect(parseDoCommand('/do shared_write notes/a.txt hello')).toMatchObject({
      kind: 'shared_write',
    });
    expect(parseDoCommand('/do memory_write the port is 4937')).toMatchObject({
      kind: 'memory_write',
      text: 'the port is 4937',
    });
    expect(parseDoCommand('/do skill_save greet Say hello.')).toMatchObject({
      kind: 'skill_save',
      name: 'greet',
      body: 'Say hello.',
    });
    expect(parseDoCommand('/do skill_enable greet')).toMatchObject({
      kind: 'skill_enable',
      name: 'greet',
    });
    expect(parseDoCommand('/do mcp_call echo {"text":"ping"}')).toMatchObject({
      kind: 'mcp_call',
      tool: 'echo',
      args: { text: 'ping' },
    });
    expect(parseDoCommand('/do mcp_call pi.echo {"text":"ping"}')).toMatchObject({
      kind: 'mcp_call',
      tool: 'pi.echo',
      args: { text: 'ping' },
    });
    expect(parseDoCommand('/do browser_navigate https://example.com/docs')).toMatchObject({
      kind: 'browser_navigate',
      url: 'https://example.com/docs',
    });
    expect(parseDoCommand('/do browser_navigate x.com')).toMatchObject({
      kind: 'browser_navigate',
      url: 'https://x.com/',
    });
    expect(parseDoCommand('/do browser_click #go')).toMatchObject({
      kind: 'browser_click',
      selector: '#go',
    });
    expect(parseDoCommand('/do browser_type #box hello fauve')).toMatchObject({
      kind: 'browser_type',
      selector: '#box',
      text: 'hello fauve',
    });
  });

  it('rejects paths, URLs, and MCP arguments that are not safe', () => {
    expect(parseDoCommand('/do workspace_write ../secret.txt hi')).toMatchObject({
      kind: 'invalid',
      message: 'Path must stay inside the golem workspace',
    });
    expect(parseDoCommand('/do shared_write /tmp/x hi')).toMatchObject({
      kind: 'invalid',
      message: 'Path must stay inside shared files',
    });
    expect(parseDoCommand('/do browser_navigate file:///etc/passwd')).toMatchObject({
      kind: 'invalid',
      message: 'Browser URL must be http or https',
    });
    expect(parseDoCommand('/do mcp_call echo [1]')).toMatchObject({
      kind: 'invalid',
      message: 'MCP arguments must be a JSON object',
    });
    expect(parseDoCommand('/do skill_save Bad Name hello')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do mouse_move 10; rm 1')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do key_press Enter')).toMatchObject({ kind: 'invalid' });
  });

  it('rejects an unknown action, a missing path, and a path that leaves the sandbox', () => {
    expect(parseDoCommand('/do')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do nope hi')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do send_message hi')).toMatchObject({
      kind: 'send_message',
      text: 'hi',
      riskLevel: 'high',
    });
    expect(parseDoCommand('/do send_message')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do write_file hello.txt')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do write_file ../secret.txt hi')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do write_file /tmp/x hi')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do write_file notes/../../x hi')).toMatchObject({ kind: 'invalid' });
    expect(parseDoCommand('/do write_file notes\\x hi')).toMatchObject({ kind: 'invalid' });
  });

  it('parses screenshot, pointer, and keyboard actions', () => {
    expect(parseDoCommand('/do screenshot')).toMatchObject({
      kind: 'screenshot',
      riskLevel: 'high',
      argsSummary: 'screenshot',
    });
    expect(parseDoCommand('/do mouse_move 10 20')).toMatchObject({
      kind: 'mouse_move',
      x: 10,
      y: 20,
      argsSummary: 'mouse_move 10 20',
    });
    expect(parseDoCommand('/do mouse_click 10 20 right')).toMatchObject({
      kind: 'mouse_click',
      button: 'right',
      argsSummary: 'mouse_click right 10 20',
    });
    expect(parseDoCommand('/do key_press Return')).toMatchObject({
      kind: 'key_press',
      key: 'Return',
    });
    expect(parseDoCommand('/do key_type hello')).toMatchObject({
      kind: 'key_type',
      text: 'hello',
      argsSummary: 'key_type (5 bytes)',
    });
    expect(needsDeviceScreenshot('screenshot')).toBe(true);
    expect(needsDeviceScreenshot('browser_navigate')).toBe(true);
    expect(needsDeviceScreenshot('write_file')).toBe(false);
  });
});
