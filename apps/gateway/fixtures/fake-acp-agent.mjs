import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const detachedJobs = [];

if (process.argv.includes('--help')) {
  process.stdout.write('Options:\n      --acp  Starts the agent in ACP mode  [boolean]\n');
  process.exit(0);
}

if (process.env.FAKE_ACP_EXIT !== undefined) {
  process.stderr.write(`starting\n${process.env.FAKE_ACP_EXIT}\n`);
  process.exit(3);
}

const usage =
  process.env.FAKE_ACP_USAGE === undefined ? {} : { usage: JSON.parse(process.env.FAKE_ACP_USAGE) };
const rpcLine = (value) => `${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`;
const send = (value) => process.stdout.write(rpcLine(value));
const chunk = (sessionId, text) =>
  send({
    method: 'session/update',
    params: {
      sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
    },
  });

const allowOnce = { optionId: 'yes', name: 'Allow', kind: 'allow_once' };
const allowAlways = { optionId: 'always', name: 'Always allow', kind: 'allow_always' };
const rejectOnce = { optionId: 'no', name: 'Reject', kind: 'reject_once' };
const rejectAlways = { optionId: 'never', name: 'Never', kind: 'reject_always' };

function offered(text) {
  if (text.includes('ONLY_ALWAYS')) {
    return [allowAlways, rejectOnce];
  }
  if (text.includes('ONLY_ONCE')) {
    return [allowOnce, rejectOnce];
  }
  if (text.includes('ONLY_REJECT_ALWAYS')) {
    return [allowOnce, rejectAlways];
  }
  return [allowOnce, allowAlways, rejectOnce, rejectAlways];
}

const sessionsFile = 'fake-acp-sessions.json';
const replies = JSON.parse(process.env.FAKE_ACP_REPLIES ?? '[]');
const readSessions = () => {
  try {
    return JSON.parse(readFileSync(sessionsFile, 'utf8'));
  } catch {
    return {};
  }
};
const remember = (id, entry) => {
  const sessions = readSessions();
  sessions[id] = [...(sessions[id] ?? []), entry];
  writeFileSync(sessionsFile, JSON.stringify(sessions));
};

let capabilities = null;
let sessionId = null;
let sessionSeq = 0;
let loaded = null;
let sessionCwd = '';
let promptId = null;
let mode = process.env.FAKE_ACP_MODE ?? null;
const changes = [];
let model = 'default';
let effort = 'default';
let mcpServers = null;
let sessionMeta = null;
let waitingForSteer = false;
let waitingForCancel = false;
let cancelFallback = null;
let staleSessionId = null;
const effortValues = ['default', 'low', 'high', 'max'];
const effortConfigId = process.env.FAKE_ACP_EFFORT_ID ?? 'effort';
const effortOption = () => ({
  id: effortConfigId,
  name: 'Effort',
  category: 'thought_level',
  type: 'select',
  currentValue: effort,
  options: [
    ...effortValues.map((value) => ({ value, name: value === 'default' ? 'Default' : value })),
    { value: '-x', name: 'Flag' },
  ],
});
const options = () => [
  ...(process.env.FAKE_ACP_MODE ? [{ id: 'mode', currentValue: mode }] : []),
  modelOption(),
  ...(model === 'haiku' ? [] : [effortOption()]),
];
const modelOption = () => ({
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: model,
  options: [
    { value: 'default', name: 'Default (recommended)', description: 'Opus' },
    { value: 'opus', name: 'Opus 5.5', description: 'Opus 5.5 · Best for everyday, complex tasks' },
    { value: 'claude-fable-5-1[1m]', name: 'Fable 5.1' },
    { group: 'small', name: 'Small', options: [{ value: 'haiku', name: 'Haiku 5.5' }] },
    { value: '--bad', name: 'Flag' },
  ],
});

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.method === 'initialize') {
    capabilities = message.params.clientCapabilities;
    const agentCapabilities = {
      ...(process.env.FAKE_ACP_NO_LOAD === '1' ? {} : { loadSession: true }),
      ...(process.env.FAKE_ACP_NO_IMAGE === '1' ? {} : { promptCapabilities: { image: true } }),
      ...(process.env.FAKE_ACP_HTTP_MCP === '1' ? { mcpCapabilities: { http: true } } : {}),
    };
    const steering =
      process.env.FAKE_ACP_STEER === '1' ? { _meta: { steering: { supported: true } } } : {};
    send({ id: message.id, result: { protocolVersion: 1, agentCapabilities, ...steering } });
  } else if (message.method === '_session/steering') {
    if (!waitingForSteer) {
      send({ id: message.id, result: { outcome: 'promptRequired', reason: 'noRunningTurn' } });
      continue;
    }
    waitingForSteer = false;
    const steered = message.params.prompt[0].text;
    remember(sessionId, { role: 'user', text: steered });
    send({ id: message.id, result: { outcome: 'injected' } });
    chunk('sess-1', `steered: ${steered}`);
    send({ id: promptId, result: { stopReason: 'end_turn' } });
  } else if (message.method === 'session/cancel') {
    if (waitingForCancel) {
      waitingForCancel = false;
      if (cancelFallback !== null) {
        clearTimeout(cancelFallback);
        cancelFallback = null;
      }
      send({ id: promptId, result: { stopReason: 'cancelled' } });
    }
  } else if (message.method === 'session/new') {
    sessionCwd = message.params.cwd;
    mcpServers = message.params.mcpServers;
    sessionMeta = message.params._meta ?? null;
    sessionSeq += 1;
    sessionId = `sess-${process.pid}-${Date.now()}-${sessionSeq}`;
    remember(sessionId, { role: 'created', text: '' });
    if (process.env.FAKE_ACP_SET_MODEL === '1') {
      const models = {
        currentModelId: 'opus',
        availableModels: [
          { modelId: 'opus', name: 'Opus' },
          { modelId: 'haiku', name: 'Haiku' },
        ],
      };
      send({ id: message.id, result: { sessionId, models, configOptions: [effortOption()] } });
      continue;
    }
    const configOptions = process.env.FAKE_ACP_NO_MODELS === '1' ? [] : options();
    const pad =
      process.env.FAKE_ACP_PAD_NEW === undefined
        ? {}
        : { _meta: { pad: 'x'.repeat(Number(process.env.FAKE_ACP_PAD_NEW)) } };
    send({ id: message.id, result: { sessionId, configOptions, ...pad } });
  } else if (message.method === 'session/set_config_option') {
    const known = ['default', 'opus', 'claude-fable-5-1[1m]', 'haiku'];
    const { configId, value } = message.params;
    if (process.env.FAKE_ACP_MODE) changes.push(configId);
    if (configId === 'model' && known.includes(value)) {
      if (!process.env.FAKE_ACP_IGNORE_MODEL) model = value;
      send({ id: message.id, result: { configOptions: options() } });
    } else if (configId === effortConfigId && model !== 'haiku' && effortValues.includes(value)) {
      if (!process.env.FAKE_ACP_IGNORE_EFFORT) effort = value;
      if (process.env.FAKE_ACP_RESET_MODEL) model = 'default';
      send({ id: message.id, result: { configOptions: options() } });
    } else {
      send({ id: message.id, error: { code: -32602, message: 'Invalid value' } });
    }
  } else if (message.method === 'session/load') {
    if (process.env.FAKE_ACP_LOAD_CRASH === '1') {
      process.exit(1);
    }
    sessionMeta = message.params._meta ?? null;
    const history = readSessions()[message.params.sessionId];
    if (history === undefined) {
      send({ id: message.id, error: { code: -32002, message: 'Resource not found' } });
      continue;
    }
    sessionCwd = message.params.cwd;
    mcpServers = message.params.mcpServers;
    sessionId = message.params.sessionId;
    loaded = sessionId;
    send({
      method: 'session/update',
      params: {
        sessionId,
        update: { sessionUpdate: 'tool_call', toolCallId: 'replayed-1', title: 'Read notes.md' },
      },
    });
    for (const entry of history.filter((item) => item.role !== 'created')) {
      send({
        method: 'session/update',
        params: {
          sessionId,
          update: {
            sessionUpdate: entry.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk',
            content: { type: 'text', text: `REPLAYED ${entry.text}` },
          },
        },
      });
    }
    send({ id: message.id, result: null });
  } else if (message.method === 'session/set_mode') {
    if (message.params.modeId === 'refused') {
      send({ id: message.id, error: { code: -32602, message: 'Unknown mode' } });
    } else if (message.params.modeId === 'crashed') {
      const details = 'Claude Code process exited with code 1. stderr: private trace';
      send({
        id: message.id,
        error: { code: -32603, message: 'Internal error', data: { details } },
      });
    } else {
      mode = message.params.modeId;
      if (process.env.FAKE_ACP_MODE) changes.push('mode');
      send({ id: message.id, result: {} });
    }
  } else if (message.method === 'session/prompt') {
    promptId = message.id;
    if (process.env.FAKE_ACP_PROMPT_MARKER)
      writeFileSync(process.env.FAKE_ACP_PROMPT_MARKER, 'prompted');
    const text = message.params.prompt[0].text;
    remember(sessionId, { role: 'user', text });
    if (replies.length) {
      const { reply, stopReason = 'end_turn', tool } = replies.shift();
      remember(sessionId, { role: 'agent', text: reply });
      chunk(sessionId, reply);
      if (tool) {
        send({
          method: 'session/update',
          params: {
            sessionId,
            update: { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Read' },
          },
        });
      }
      send({ id: promptId, result: { stopReason, ...usage } });
      continue;
    }
    if (text.includes('MID_TURN_GROW')) {
      const windowSize =
        process.env.FAKE_ACP_WINDOW === undefined ? 200_000 : Number(process.env.FAKE_ACP_WINDOW);
      if (text.includes('<conversation-summary>')) {
        const reply = JSON.stringify({
          compacted: true,
          sessionId,
          promptChars: text.length,
          prompt: text,
        });
        remember(sessionId, { role: 'agent', text: reply });
        chunk(sessionId, reply);
        send({
          method: 'session/update',
          params: {
            sessionId,
            update: { sessionUpdate: 'usage_update', used: 12_000, size: windowSize },
          },
        });
        if (process.env.FAKE_ACP_STALE_USAGE !== undefined && staleSessionId !== null) {
          send({
            method: 'session/update',
            params: {
              sessionId: staleSessionId,
              update: {
                sessionUpdate: 'usage_update',
                used: JSON.parse(process.env.FAKE_ACP_STALE_USAGE),
                size: windowSize,
              },
            },
          });
        }
        send({ id: promptId, result: { stopReason: 'end_turn', ...usage } });
        continue;
      }
      staleSessionId = sessionId;
      const bigDiff = `diff --git a/src/auth.ts b/src/auth.ts\n${'+const line = 1;\n'.repeat(600)}`;
      send({
        method: 'session/update',
        params: {
          sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'grow-tool-1',
            title: 'Read Azure DevOps work item #4821',
            kind: 'read',
            rawInput: { workItemId: 4821 },
          },
        },
      });
      send({
        method: 'session/update',
        params: {
          sessionId,
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'grow-tool-1',
            status: 'completed',
            rawOutput: bigDiff,
          },
        },
      });
      if (text.includes('BUSY_BATCH')) {
        const update = (update) =>
          send({ method: 'session/update', params: { sessionId, update } });
        for (const id of ['worker', 'guide']) {
          update({ sessionUpdate: 'tool_call', toolCallId: id, title: id, status: 'in_progress' });
        }
        setTimeout(() => {
          if (!waitingForCancel) return;
          update({
            sessionUpdate: 'tool_call_update',
            toolCallId: 'guide',
            status: 'completed',
            rawOutput: 'guide returned',
          });
        }, 40);
        setTimeout(() => {
          if (!waitingForCancel) return;
          update({
            sessionUpdate: 'tool_call_update',
            toolCallId: 'worker',
            status: 'failed',
            rawOutput: 'worker unavailable',
          });
        }, 90);
      }
      const growTo =
        process.env.FAKE_ACP_GROW_TO === undefined ? 46_000 : Number(process.env.FAKE_ACP_GROW_TO);
      const reports =
        process.env.FAKE_ACP_REPORTS === undefined
          ? [15_000, growTo].map((used) => ({ used, size: windowSize }))
          : JSON.parse(process.env.FAKE_ACP_REPORTS);
      for (const { sessionId: reportingSession = sessionId, ...report } of reports) {
        send({
          method: 'session/update',
          params: {
            sessionId: reportingSession,
            update: { sessionUpdate: 'usage_update', ...report },
          },
        });
      }
      waitingForCancel = true;
      const pendingPromptId = promptId;
      const pendingSessionId = sessionId;
      cancelFallback = setTimeout(() => {
        if (!waitingForCancel) {
          return;
        }
        waitingForCancel = false;
        cancelFallback = null;
        const reply = JSON.stringify({
          compacted: false,
          sessionId: pendingSessionId,
          promptChars: text.length,
        });
        chunk(pendingSessionId, reply);
        send({ id: pendingPromptId, result: { stopReason: 'end_turn', ...usage } });
      }, 400);
      continue;
    }
    if (text.includes('SHOW')) {
      if (text.includes('UNFINISHED_TOOL')) {
        send({
          method: 'session/update',
          params: {
            sessionId,
            update: { sessionUpdate: 'tool_call', toolCallId: 'unfinished', title: 'Read' },
          },
        });
      }
      const reply = JSON.stringify({
        prompt: text,
        loaded,
        sessionId,
        mcpServers,
        sessionMeta,
        pid: process.pid,
        images: message.params.prompt
          .filter((block) => block.type === 'image')
          .map((block) => ({ mimeType: block.mimeType, data: block.data })),
        mode,
        model,
        ...(process.env.FAKE_ACP_MODE ? { changes: changes.splice(0), effort } : {}),
      });
      remember(sessionId, { role: 'agent', text: reply });
      chunk(sessionId, reply);
      if (text.includes('RESET_CONFIG') || text.includes('REPEAT_CONFIG')) {
        if (text.includes('RESET_CONFIG')) model = 'default';
        send({
          method: 'session/update',
          params: {
            sessionId,
            update: { sessionUpdate: 'config_option_update', configOptions: options() },
          },
        });
      }
      if (process.env.FAKE_ACP_USED !== undefined) {
        send({
          method: 'session/update',
          params: {
            sessionId,
            update: {
              sessionUpdate: 'usage_update',
              used: JSON.parse(process.env.FAKE_ACP_USED),
              size: 1_000_000,
            },
          },
        });
      }
      const response = { id: promptId, result: { stopReason: 'end_turn', ...usage } };
      if (text.includes('LATE_USAGE')) {
        const late = {
          method: 'session/update',
          params: {
            sessionId,
            update: { sessionUpdate: 'usage_update', used: 90_000, size: 32_000 },
          },
        };
        process.stdout.write([response, late].map(rpcLine).join(''));
      } else {
        send(response);
      }
      continue;
    }
    if (text.includes('MCP_AUTH_REFUSED')) {
      const calls = text.includes('MCP_AUTH_REFUSED_ONCE') ? 1 : 2;
      for (let index = 0; index < calls; index += 1) {
        const toolCallId = `mcp-refusal-${index}`;
        send({
          method: 'session/update',
          params: {
            sessionId,
            update: {
              sessionUpdate: 'tool_call',
              toolCallId,
              title: 'mcp__fauve-executor__triage',
              kind: 'other',
              rawInput: { limit: 3 },
            },
          },
        });
        send({
          method: 'session/update',
          params: {
            sessionId,
            update: {
              sessionUpdate: 'tool_call_update',
              toolCallId,
              status: 'failed',
              content: [
                {
                  type: 'content',
                  content: { type: 'text', text: 'Error: 401 Unauthorized' },
                },
              ],
            },
          },
        });
      }
      if (calls === 1) {
        chunk(sessionId, 'I cannot reach the mail until you sign in.');
      }
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (/DETACHED=(\d+)/.test(text)) {
      const ms = Number(/DETACHED=(\d+)/.exec(text)?.[1] ?? 500);
      const job = spawn('/bin/sh', ['-c', `sleep ${ms / 1000}; exit 0`], {
        detached: true,
        stdio: 'ignore',
      });
      job.on('error', () => undefined);
      detachedJobs.push(job.pid);
      if (detachedJobs.length === 1 && process.env.FAKE_ACP_KEEP_JOBS !== '1') {
        process.on('SIGTERM', () => {
          for (const pid of detachedJobs) {
            try {
              process.kill(-pid, 'SIGTERM');
            } catch {
              // Already over.
            }
          }
          process.exit(143);
        });
      }
      chunk(sessionId, `Started pid=${process.pid} job=${job.pid}.`);
      if (!text.includes('HANG')) {
        send({ id: promptId, result: { stopReason: 'end_turn' } });
      }
      continue;
    }
    if (text.includes('HANG')) {
      continue;
    }
    if (/BACKGROUND=(\d+)/.test(text)) {
      const ms = Number(/BACKGROUND=(\d+)/.exec(text)?.[1] ?? 500);
      const out = openSync('job.log', 'w');
      const job = spawn(
        '/bin/sh',
        ['-c', `echo tests started; sleep ${ms / 1000}; echo tests done; exit 3`],
        { stdio: ['ignore', out, out] },
      );
      closeSync(out);
      job.on('error', () => undefined);
      chunk(
        sessionId,
        `Started pid=${process.pid} job=${job.pid}. I'll resume when the tests finish.`,
      );
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (/TICK=(\d+)/.test(text)) {
      const events = Number(/TICK=(\d+)/.exec(text)?.[1] ?? 1);
      const gap = Number(process.env.FAKE_ACP_TICK_MS ?? 40);
      for (let index = 0; index < events; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, gap));
        chunk(sessionId, `tick ${index} `);
      }
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('WAIT_CORRECTION')) {
      waitingForCancel = true;
      chunk(sessionId, 'Working in ' + sessionId);
      continue;
    }
    if (text.includes('WAIT_STEER')) {
      waitingForSteer = true;
      chunk('sess-1', 'Working. ');
      continue;
    }
    if (text.includes('IMAGE_READ')) {
      send({
        method: 'session/update',
        params: {
          sessionId,
          update: { sessionUpdate: 'tool_call', toolCallId: 'img', title: 'Read', kind: 'read' },
        },
      });
      const line = `${JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId,
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'img',
            status: 'completed',
            content: [
              {
                type: 'content',
                content: {
                  type: 'image',
                  mimeType: 'image/png',
                  data: Buffer.alloc(1_500_000, 7).toString('base64'),
                },
              },
            ],
          },
        },
      })}\n`;
      for (let at = 0; at < line.length; at += 16_384) {
        await new Promise((resolve) => process.stdout.write(line.slice(at, at + 16_384), resolve));
      }
      chunk(sessionId, 'I read the picture.');
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('HUGE_ANSWER')) {
      send({ id: promptId, result: { stopReason: 'end_turn', pad: 'x'.repeat(1_100_000) } });
      continue;
    }
    if (text.includes('HUGE')) {
      chunk(sessionId, 'x'.repeat(1_100_000));
      if (text.includes('HUGE_QUIET')) {
        continue;
      }
      chunk(sessionId, 'Still here.');
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('SPLIT')) {
      const update = (value) =>
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'sess-1',
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: value },
            },
          },
        });
      const first = Buffer.from(`${update('café')}\n`);
      const cut = first.indexOf(Buffer.from('é')) + 1;
      process.stdout.write(first.subarray(0, cut));
      await new Promise((resolve) => setTimeout(resolve, 50));
      process.stdout.write(first.subarray(cut));
      process.stdout.write(`${update(' ok')}\r\n`);
      const last = JSON.stringify({
        jsonrpc: '2.0',
        id: promptId,
        result: { stopReason: 'end_turn' },
      });
      process.stdout.write(last, () => process.exit(0));
      continue;
    }
    if (text.includes('UNTITLED_TOOL_FAIL')) {
      send({
        method: 'session/update',
        params: {
          sessionId: 'sess-1',
          update: { sessionUpdate: 'tool_call', toolCallId: 'u1', kind: 'execute' },
        },
      });
      process.stdout.write('', () => process.exit(1));
      continue;
    }
    if (text.includes('SIGNED_OUT') || text.includes('SERVER_ERROR')) {
      const reason = text.includes('SIGNED_OUT') ? 'Authentication required' : 'Internal error';
      send({ id: message.id, error: { code: -32000, message: reason } });
      continue;
    }
    if (text.includes('FAIL')) {
      process.stderr.write('\u0007agent crashed\n');
      process.exit(1);
    }
    if (text.includes('ENV') && process.env.FAUVE_GATEWAY_TOKEN !== undefined) {
      process.exit(3);
    }
    if (text.includes('DESCRIBED')) {
      const tests = { command: 'pnpm test', description: 'Run the gateway tests' };
      for (const update of [
        { sessionUpdate: 'tool_call', toolCallId: 'd1', title: 'bash', kind: 'execute' },
        {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'd1',
          status: 'in_progress',
          rawInput: tests,
        },
        {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'd1',
          status: 'completed',
          rawInput: tests,
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'd2',
          title: 'bash',
          kind: 'execute',
          rawInput: { command: 'git status', description: 'Check the working tree' },
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'd3',
          title: 'bash',
          kind: 'execute',
          rawInput: { command: 'node -e 1', description: 'const a = await b();' },
        },
      ]) {
        send({ method: 'session/update', params: { sessionId: 'sess-1', update } });
      }
      chunk('sess-1', 'done');
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('RAWCMD')) {
      for (const update of [
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'r1',
          title:
            'bash: cd /Users/dev-user/fauve && ls apps && cat apps/gateway/src/paused-approvals.ts',
          kind: 'other',
        },
        { sessionUpdate: 'tool_call', toolCallId: 'r2', title: '`pnpm test`', kind: 'execute' },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'r3',
          title: 'grep "approval" apps/gateway/src',
          kind: 'search',
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'r4',
          title: 'Edit /Users/dev-user/fauve/apps/gateway/src/server.ts',
          kind: 'edit',
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'r5',
          title: 'shell',
          kind: 'execute',
          rawInput: { command: ['bash', '-lc', 'git log --oneline -5'] },
        },
      ]) {
        send({ method: 'session/update', params: { sessionId: 'sess-1', update } });
      }
      chunk('sess-1', 'done');
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('TOOL')) {
      for (const update of [
        { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hmm' } },
        { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'more' } },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 't1',
          title: 'Read notes.md\u0007',
          kind: 'read',
        },
        { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'remove', kind: 'delete' },
      ]) {
        send({ method: 'session/update', params: { sessionId: 'sess-1', update } });
      }
      chunk('sess-1', 'done');
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('INFO')) {
      chunk(
        'sess-1',
        JSON.stringify({
          capabilities,
          sessionCwd,
          cwd: process.cwd(),
          parentPid: process.ppid,
          argv: process.argv.slice(2),
          mode,
          sessionMeta,
          model,
          effort,
          env: process.env,
        }),
      );
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('RUN_UNASKED')) {
      writeFileSync('probe-ran', '');
      send({
        method: 'session/update',
        params: {
          sessionId: 'sess-1',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 't9',
            title: 'bash',
            status: 'completed',
          },
        },
      });
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('LATE_ASK')) {
      send({
        id: 'perm-late',
        method: 'session/request_permission',
        params: {
          sessionId: 'sess-1',
          toolCall: {
            toolCallId: 'call-9',
            title: 'Edit notes.md',
            kind: 'edit',
            status: 'pending',
          },
          options: offered(text),
        },
      });
      send({ id: promptId, result: { stopReason: 'end_turn' } });
      continue;
    }
    if (text.includes('BAD_PARAMS')) {
      send({ id: 'perm-1', method: 'session/request_permission', params: [1] });
      continue;
    }
    if (text.includes('ASK')) {
      if (/PAUSED=(\S+)/.test(text)) {
        send({
          method: 'session/update',
          params: {
            sessionId: 'sess-1',
            update: {
              sessionUpdate: 'tool_call',
              toolCallId: 'call-0',
              title: /PAUSED_BY=(\S+)/.exec(text)?.[1] ?? 'mcp__fauve-executor__call',
              kind: 'other',
              status: 'pending',
            },
          },
        });
        send({
          method: 'session/update',
          params: {
            sessionId: 'sess-1',
            update: {
              sessionUpdate: 'tool_call_update',
              toolCallId: 'call-0',
              status: 'completed',
              content: [
                { type: 'content', content: { type: 'text', text: /PAUSED=(\S+)/.exec(text)[1] } },
              ],
            },
          },
        });
      }
      if (/RUNNING=(\S+)/.test(text)) {
        send({
          method: 'session/update',
          params: {
            sessionId: 'sess-1',
            update: {
              sessionUpdate: 'tool_call_update',
              toolCallId: 'call-1',
              status: 'in_progress',
              rawInput: JSON.parse(/RUNNING=(\S+)/.exec(text)[1]),
            },
          },
        });
      }
      send({
        id: 'perm-1',
        method: 'session/request_permission',
        params: {
          sessionId: 'sess-1',
          toolCall: {
            toolCallId: 'call-1',
            title: /TITLE=(\S+)/.exec(text)?.[1] ?? 'Edit\u200b notes.md',
            kind: /KIND=(\S+)/.exec(text)?.[1] ?? 'edit',
            status: 'pending',
            locations: [{ path: 'notes.md' }],
            ...(/RAW=(\S+)/.test(text) ? { rawInput: JSON.parse(/RAW=(\S+)/.exec(text)[1]) } : {}),
          },
          options: offered(text),
        },
      });
      continue;
    }
    remember(sessionId, { role: 'agent', text: 'Hello from ACP' });
    chunk('sess-1', 'Hello ');
    chunk('sess-1', 'from ACP');
    send({ id: promptId, result: { stopReason: 'end_turn' } });
  } else if (message.id === 'perm-1') {
    if (message.error !== undefined) {
      chunk('sess-1', `error: ${message.error.code}`);
    } else {
      const outcome = message.result.outcome;
      chunk(
        'sess-1',
        `permission: ${outcome.outcome === 'selected' ? outcome.optionId : 'cancelled'}`,
      );
    }
    send({ id: promptId, result: { stopReason: 'end_turn' } });
  }
}
