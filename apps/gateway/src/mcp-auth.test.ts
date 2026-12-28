import type { McpServer } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { refusedOwnServer } from './acp-provider.js';
import {
  McpSignInNeededError,
  maxMcpAuthRefusals,
  mcpAuthRefusal,
  mcpSignInNotice,
  saysNeedsSignIn,
} from './mcp-auth.js';
import { LastingProviderError } from './provider-retry.js';

const executor: McpServer = {
  name: 'executor',
  type: 'http',
  url: 'https://mcp.executor.sh',
  headers: [],
};

const failed = (text: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  sessionUpdate: 'tool_call_update',
  toolCallId: 'call-1',
  status: 'failed',
  title: 'mcp__fauve-executor__triage',
  kind: 'other',
  rawInput: { limit: 3 },
  content: [{ type: 'content', content: { type: 'text', text } }],
  ...extra,
});

describe('mcp auth refusal', () => {
  it('reads the words a server uses for a missing or expired sign-in', () => {
    for (const text of [
      'Error: 401 Unauthorized',
      'request failed with 403',
      'HTTP 401: invalid_token',
      'OAuth token expired, please sign in again',
      'Error: refresh failed with invalid_grant',
      'the server says authentication required',
      'MCP server "fauve-executor" needs authentication',
      'www-authenticate: Bearer resource_metadata="…"',
      'sign-in required',
    ]) {
      expect(mcpAuthRefusal(text), text).toBe(true);
    }
  });

  it('leaves a tool that failed on its own alone', () => {
    for (const text of [
      'Error: connect ETIMEDOUT',
      'No message found with that id',
      'rate limited, try again in 30 s',
      'the file does not exist',
      '400 Bad Request',
      '',
    ]) {
      expect(mcpAuthRefusal(text), text).toBe(false);
    }
  });

  it('names the server whose call a failed update says was refused', () => {
    expect(refusedOwnServer(failed('Error: 401 Unauthorized'), [executor])).toBe('executor');
    expect(refusedOwnServer(failed('connect ETIMEDOUT'), [executor])).toBeNull();
    expect(
      refusedOwnServer(failed('Error: 401 Unauthorized', { status: 'completed' }), [executor]),
    ).toBeNull();
    expect(refusedOwnServer(failed('Error: 401 Unauthorized'), [])).toBeNull();
    expect(
      refusedOwnServer(failed('Error: 401 Unauthorized', { title: 'mcp__fauve-mail__inbox' }), [
        executor,
      ]),
    ).toBeNull();
    expect(
      refusedOwnServer(failed('Error: 401 Unauthorized', { title: 'mcp__fauve-browser__open' }), [
        executor,
      ]),
    ).toBeNull();
  });

  it('reads the refusal from the answer the agent kept, too', () => {
    expect(
      refusedOwnServer(failed('', { content: [], rawOutput: { error: 'token expired' } }), [
        executor,
      ]),
    ).toBe('executor');
  });
});

describe('mcp sign-in notice', () => {
  it('keeps the words the chat card reads, one line per server', () => {
    expect(mcpSignInNotice(['executor'])).toBe(
      'MCP server "fauve-executor" needs authentication: its tools stay unavailable until you sign in.',
    );
    expect(mcpSignInNotice(['executor', 'mail']).split('\n')).toHaveLength(2);
    expect(mcpSignInNotice([])).toBe('');
    expect(mcpSignInNotice([''])).toBe('');
  });

  it('knows when a reply already carries it', () => {
    expect(saysNeedsSignIn(mcpSignInNotice(['executor']), 'executor')).toBe(true);
    expect(saysNeedsSignIn('I cannot reach the mail.', 'executor')).toBe(false);
  });

  it('stops the turn with a lasting error, so it is not retried', () => {
    const error = new McpSignInNeededError('executor');
    expect(error).toBeInstanceOf(LastingProviderError);
    expect(error.message).toContain('executor');
    expect(error.message.startsWith('Stopped: ')).toBe(true);
    expect(maxMcpAuthRefusals).toBe(2);
  });
});
