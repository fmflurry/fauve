import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const store = process.env.FAKE_AGY_STORE ?? '';
const signedIn = () =>
  store === '' || (existsSync(store) && readFileSync(store, 'utf8').trim() === 'in');

if (args.includes('--login')) {
  if (process.env.FAKE_AGY_LOG !== undefined) {
    appendFileSync(
      process.env.FAKE_AGY_LOG,
      `${JSON.stringify({
        args,
        noBrowser: process.env.NO_BROWSER ?? null,
        browser: process.env.BROWSER ?? null,
      })}\n`,
    );
  }
  const url =
    process.env.FAKE_AGY_URL ??
    'https://accounts.google.com/o/oauth2/auth?client_id=test&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback';
  if (process.env.FAKE_AGY_ANSI === '1') {
    process.stdout.write(
      `\u001b[36mOpen this URL:\u001b[0m \u001b]8;;${url}\u0007${url}\u001b]8;;\u0007\n`,
    );
  } else {
    process.stdout.write(`Visit the following URL to authorize:\n${url}\n`);
  }
  process.stdout.write('Enter the authorization code:\n');

  const rl = createInterface({ input: process.stdin });
  rl.once('line', (line) => {
    rl.close();
    const submitted = line.trim();
    if (
      process.env.FAKE_AGY_FAIL === '1' ||
      submitted === '' ||
      submitted === 'bad-code' ||
      submitted.startsWith('bad-code')
    ) {
      process.stderr.write(`Failed to authenticate: rejected code ${submitted}\n`);
      process.exit(1);
    }
    if (store !== '') {
      writeFileSync(store, 'in');
    }
    process.stdout.write('Successfully signed in!\n');
    process.exit(0);
  });
} else {
  if (process.env.FAKE_AGY_ACP_LOG !== undefined) {
    appendFileSync(
      process.env.FAKE_AGY_ACP_LOG,
      `${JSON.stringify({
        args,
        noBrowser: process.env.NO_BROWSER ?? null,
      })}\n`,
    );
  }

  const send = (message) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const sessionId = `agy-${process.pid}`;
  let model = 'gemini-3-pro';
  let thoughtLevel = 'medium';
  let lastAnswer = null;
  let lastMcpServers = [];
  let pending = null;

  const configOptions = () => [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: model,
      options: [
        { value: 'gemini-3-pro', name: 'Gemini 3 Pro' },
        { value: 'gemini-3-flash', name: 'Gemini 3 Flash' },
      ],
    },
    {
      id: 'thought_level',
      name: 'Thinking Level',
      category: 'thought_level',
      type: 'select',
      currentValue: thoughtLevel,
      options: ['low', 'medium', 'high', 'xhigh'].map((value) => ({
        value,
        name: value,
      })),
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
      send({
        id: message.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: false } },
          agentInfo: { name: 'antigravity', title: 'Antigravity', version: '1.0.0' },
        },
      });
    } else if (message.method === 'session/new') {
      if (!signedIn()) {
        if (process.env.FAKE_AGY_PROMPT_STDOUT === '1') {
          const url =
            process.env.FAKE_AGY_URL ??
            'https://accounts.google.com/o/oauth2/auth?client_id=test&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback';
          process.stdout.write(`${url}\nEnter the authorization code:\n`);
          continue;
        }
        const errCode = Number(process.env.FAKE_AGY_ERR_CODE ?? -32000);
        const errMsg =
          errCode === -32603
            ? 'No browser is available here. Run agy acp --login to sign in.'
            : 'Authentication required. Run agy acp --login.';
        send({
          id: message.id,
          error: { code: errCode, message: errMsg },
        });
        continue;
      }
      lastMcpServers = Array.isArray(params.mcpServers) ? params.mcpServers : [];
      send({
        id: message.id,
        result: { sessionId, configOptions: configOptions() },
      });
    } else if (message.method === 'session/set_config_option') {
      if (params.configId === 'model' && typeof params.value === 'string') {
        model = params.value;
      } else if (params.configId === 'thought_level' && typeof params.value === 'string') {
        thoughtLevel = params.value;
      }
      send({ id: message.id, result: { configOptions: configOptions() } });
    } else if (message.method === 'session/prompt') {
      const promptText = Array.isArray(params.prompt)
        ? params.prompt.map((part) => part?.text ?? '').join('\n')
        : '';
      if (promptText.includes('ASK')) {
        pending = message.id;
        const toolCall = {
          toolCallId: 'tool-1',
          status: 'pending',
          title: 'bash: ls',
          kind: 'execute',
        };
        send({
          method: 'session/update',
          params: { sessionId, update: { sessionUpdate: 'tool_call', ...toolCall } },
        });
        send({
          id: 99,
          method: 'session/request_permission',
          params: {
            sessionId,
            toolCall,
            options: [
              { optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' },
              { optionId: 'allow_always', kind: 'allow_always', name: 'Always allow' },
              { optionId: 'reject_once', kind: 'reject_once', name: 'Reject' },
            ],
          },
        });
        continue;
      }
      chunk(
        JSON.stringify({
          args,
          noBrowser: process.env.NO_BROWSER ?? null,
          model,
          thoughtLevel,
          mcpServers: lastMcpServers,
          answer: lastAnswer,
        }),
      );
      send({ id: message.id, result: { stopReason: 'end_turn' } });
    } else if (message.id === 99 && message.method === undefined && pending !== null) {
      lastAnswer = message.result?.outcome ?? null;
      chunk(
        JSON.stringify({
          args,
          noBrowser: process.env.NO_BROWSER ?? null,
          model,
          thoughtLevel,
          mcpServers: lastMcpServers,
          answer: lastAnswer,
        }),
      );
      send({ id: pending, result: { stopReason: 'end_turn' } });
      pending = null;
    }
  }
}
