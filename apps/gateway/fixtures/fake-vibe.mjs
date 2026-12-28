import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const store = process.env.FAKE_VIBE_STORE ?? '';
const signedIn = () => store !== '' && existsSync(store) && readFileSync(store, 'utf8') === 'in';
const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const sessionId = `vibe-${process.pid}`;

const levels = {
  'mistral-large-4-0': ['low', 'medium', 'high'],
  'mistral-medium-3.5': ['off', 'high'],
};
let mode = 'accept-edits';
let model = 'mistral-large-4-0';
let thinking = 'high';
let lastAnswer = null;
let pending = null;
const title = (value) => value.charAt(0).toUpperCase() + value.slice(1);
const configOptions = () => [
  {
    id: 'mode',
    name: 'Session Mode',
    category: 'mode',
    type: 'select',
    currentValue: mode,
    options: ['ask', 'accept-edits', 'auto-approve'].map((value) => ({ value, name: value })),
  },
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: model,
    options: [
      {
        value: 'mistral-large-4-0',
        name: 'Mistral Large 4',
        description: 'mistral-large-4-0',
        _meta: { thinking_levels: levels['mistral-large-4-0'] },
      },
      {
        value: 'mistral-medium-3.5',
        name: 'Mistral Medium 3.5',
        description: 'mistral-vibe-cli-latest',
        _meta: { thinking_levels: levels['mistral-medium-3.5'] },
      },
    ],
  },
  {
    id: 'thinking',
    name: 'Thinking',
    category: 'thought_level',
    type: 'select',
    currentValue: thinking,
    options: levels[model].map((value) => ({ value, name: title(value) })),
  },
];
const chunk = (text) =>
  send({
    method: 'session/update',
    params: {
      sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
    },
  });

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  const params = message.params ?? {};
  if (message.method === 'initialize') {
    const delegated =
      params.clientCapabilities?._meta?.['browser-auth-delegated'] === true &&
      process.env.FAKE_VIBE_NO_DELEGATED !== '1';
    const method = (id) => ({ id, name: 'Sign in through Mistral AI Studio' });
    send({
      id: message.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: false } },
        authMethods: [
          method('browser-auth'),
          ...(delegated ? [method('browser-auth-delegated')] : []),
        ],
        agentInfo: { name: '@mistralai/mistral-vibe', title: 'Mistral Vibe', version: '3.2.1' },
      },
    });
  } else if (message.method === '_auth/status') {
    send({
      id: message.id,
      result: { authenticated: signedIn(), authState: signedIn() ? 'os_keyring' : 'signed_out' },
    });
  } else if (message.method === '_account/read' && params.sessionId === sessionId) {
    send({
      id: message.id,
      result: {
        api_key: 'private',
        budget: {
          usage_percentage: 28.5,
          reset_at: '2027-01-01T00:00:00Z',
          windows: [{ name: 'week', usage_percentage: 0, resets_at: null }],
        },
      },
    });
  } else if (message.method === 'authenticate') {
    if (process.env.FAKE_VIBE_AUTH_LOG !== undefined) {
      appendFileSync(process.env.FAKE_VIBE_AUTH_LOG, `${JSON.stringify(params)}\n`);
    }
    const args = params._meta ?? {};
    if (params.methodId !== 'browser-auth-delegated') {
      send({
        id: message.id,
        error: { code: -32603, message: 'Failed to open browser for sign-in.' },
      });
    } else if ((args.action ?? 'start') === 'start') {
      send({
        id: message.id,
        result: {
          _meta: {
            'browser-auth-delegated': {
              attemptId: 'attempt-1',
              expiresAt: '2026-12-07T00:10:00Z',
              ...(process.env.VIBE_CLI_OIDC_FLOW === 'device' && !process.env.FAKE_VIBE_URL
                ? { flow: 'device', userCode: 'ABCD-EFGH', deviceCode: 'private' }
                : {}),
              signInUrl:
                process.env.FAKE_VIBE_URL ??
                (process.env.VIBE_CLI_OIDC_FLOW === 'device'
                  ? 'https://auth.mistral.ai/device'
                  : 'https://console.mistral.ai/vibe/sign-in?process=attempt-1'),
            },
          },
        },
      });
    } else if (args.action === 'complete' && args.attemptId === 'attempt-1') {
      const done = process.env.FAKE_VIBE_DONE ?? '';
      while (done === '' || !existsSync(done)) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (process.env.FAKE_VIBE_FAIL === '1') {
        send({ id: message.id, error: { code: -32602, message: 'Browser sign-in was denied.' } });
        continue;
      }
      writeFileSync(store, 'in');
      send({
        id: message.id,
        result: {
          _meta: { 'browser-auth-delegated': { attemptId: 'attempt-1', status: 'completed' } },
        },
      });
    } else {
      send({
        id: message.id,
        error: { code: -32602, message: `Unknown browser sign-in attempt: ${args.attemptId}` },
      });
    }
  } else if (message.method === 'session/new' || message.method === 'session/load') {
    if (!signedIn()) {
      send({
        id: message.id,
        error: { code: -32000, message: 'Missing API key for mistral provider.' },
      });
      continue;
    }
    send({
      id: message.id,
      result: {
        ...(message.method === 'session/new' ? { sessionId } : {}),
        modes: {
          currentModeId: mode,
          availableModes: ['ask', 'accept-edits', 'auto-approve'].map((id) => ({ id, name: id })),
        },
        configOptions: configOptions(),
      },
    });
  } else if (message.method === 'session/set_mode') {
    mode = params.modeId;
    send({ id: message.id, result: {} });
  } else if (message.method === 'session/set_config_option') {
    if (params.configId === 'model') {
      model = params.value;
      if (!levels[model].includes(thinking)) {
        thinking = 'high';
      }
    } else if (params.configId === 'thinking') {
      thinking = params.value;
    } else if (params.configId === 'mode') {
      mode = params.value;
    }
    send({ id: message.id, result: { configOptions: configOptions() } });
  } else if (message.method === 'session/cancel') {
    if (pending !== null) {
      send({ id: pending, result: { stopReason: 'cancelled' } });
      pending = null;
    }
  } else if (message.method === 'session/prompt') {
    const text = params.prompt
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    if (text.includes('ASK')) {
      const toolCall = {
        toolCallId: 'call-1',
        status: 'pending',
        title: 'bash: ls',
        kind: 'execute',
      };
      send({
        method: 'session/update',
        params: { sessionId, update: { sessionUpdate: 'tool_call', ...toolCall } },
      });
      send({
        id: 900,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall,
          options: [
            { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
            {
              optionId: 'allow_always',
              name: 'Allow for remainder of this session',
              kind: 'allow_always',
            },
            { optionId: 'allow_always_permanent', name: 'Always allow', kind: 'allow_always' },
            { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
          ],
        },
      });
      pending = message.id;
      continue;
    }
    chunk(
      JSON.stringify({
        mode,
        model,
        thinking,
        connectors: process.env.VIBE_ENABLE_CONNECTORS ?? null,
        approval: process.env.VIBE_DEFAULT_APPROVAL_POLICY ?? null,
        answer: lastAnswer,
      }),
    );
    send({ id: message.id, result: { stopReason: 'end_turn' } });
  } else if (message.id === 900 && message.method === undefined) {
    lastAnswer = message.result?.outcome ?? null;
    if (pending !== null) {
      chunk(JSON.stringify({ mode, model, thinking, answer: lastAnswer }));
      send({ id: pending, result: { stopReason: 'end_turn' } });
      pending = null;
    }
  } else if (message.id !== undefined && message.method !== undefined) {
    send({
      id: message.id,
      error: { code: -32601, message: `Method not found: ${message.method}` },
    });
  }
}
