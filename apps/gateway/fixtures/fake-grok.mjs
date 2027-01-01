import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const command = process.argv.slice(2).join(' ');
const account = path.join(process.env.GROK_HOME, 'signed-in');
if (command === 'login --device-auth') {
  const url = process.env.TEST_URL ?? 'https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH';
  process.stderr.write(`  ${url}\n\nConfirm this code in your browser:\n\n  ABCD-EFGH\n`);
  if (process.env.TEST_LOGIN === 'pending') setInterval(() => {}, 1_000);
  else if (!process.env.TEST_LOGIN) writeFileSync(account, 'ok');
} else if (command === 'agent stdio') {
  let promptId;
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params, result } = JSON.parse(line);
    const send = (payload) =>
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...payload }) + '\n');
    if (method === 'initialize') {
      send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
    } else if (method === 'session/new') {
      if (!existsSync(account)) {
        send({ id, error: { code: -32000, message: 'Authentication required' } });
        continue;
      }
      const configOptions = [
        {
          id: 'model',
          category: 'model',
          type: 'select',
          currentValue: 'grok-4.6',
          options: [{ value: 'grok-4.6', name: 'Grok 4.6' }],
        },
        {
          id: 'reasoning_effort',
          category: 'thought_level',
          type: 'select',
          currentValue: 'high',
          options: [{ value: 'high', name: 'High' }],
        },
      ];
      send({ id, result: { sessionId: 'session', configOptions } });
    } else if (method === 'session/prompt') {
      if (params.prompt[0].text.includes('ASK_WRITE')) {
        promptId = id;
        send({
          id: 'write',
          method: 'session/request_permission',
          params: {
            sessionId: params.sessionId,
            toolCall: { toolCallId: 'write', title: 'Write notes', kind: 'edit' },
            options: [{ optionId: 'deny', kind: 'reject_once', name: 'Deny' }],
          },
        });
        continue;
      }
      send({
        method: 'session/update',
        params: {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Ready' },
          },
        },
      });
      send({ id, result: { stopReason: 'end_turn' } });
    } else if (id === 'write') {
      if (result.outcome.optionId !== 'deny') process.exit(1);
      send({ id: promptId, result: { stopReason: 'cancelled' } });
    } else {
      send({ id, error: { code: -32601, message: 'Unsupported method' } });
    }
  }
} else process.exitCode = 1;
