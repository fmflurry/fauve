import process from 'node:process';
import { documentTest } from './documents.mjs';
import { score, ready } from './judge.mjs';
import { PNG } from 'pngjs';
import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { drawPlan } from './native-plan.mjs';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const { AbortSignal, Buffer, URL, fetch, performance } = globalThis;

const log = (data) => process.stdout.write(JSON.stringify(data) + '\n');
async function bench() {
  const root = '../../dist/';
  const get = (name) => import(root + name + '.js');
  const { createMacHostDriver, runHostCommand, startHostComputer } = await get('host-computer');
  const { nativeComputerDriver } = await get('native-computer');
  const { createComputerMcp } = await get('computer-mcp');
  const { createComputerControls } = await get('computer-control');
  const { createComputerHub } = await get('computers');
  const { EchoModelProvider } = await get('echo-provider');
  const { createGatewayServer } = await get('server');
  const { openBotStore } = await get('store');
  let check;
  const legacy = createMacHostDriver({
    exec: async (file, args, stdin) => {
      if (file === '/usr/bin/osascript' && args[4] === 'input') await check();
      if (file === '/usr/bin/osascript' && args[4].startsWith('ask-'))
        throw Error('Missing permission');
      return runHostCommand(file, args, stdin);
    },
  });
  const status = await legacy.status();
  assert.ok(status.accessibility && status.screenRecording);
  const hub = createComputerHub();
  const store = openBotStore(':memory:');
  const bot = randomUUID();
  store.createBot({
    id: bot,
    name: 'Test',
    capabilities: ['computer'],
    createdAt: new Date().toISOString(),
  });
  const controls = createComputerControls({ hub, store });
  const mcp = createComputerMcp(hub, 'http://127.0.0.1', undefined, undefined, controls);
  const secret = randomUUID();
  const server = createGatewayServer({
    store,
    computers: hub,
    computerMcp: mcp,
    computerControls: controls,
    provider: new EchoModelProvider(),
    corsOrigin: 'http://127.0.0.1',
    ids: randomUUID,
    clock: () => new Date(),
    rateLimitMax: 5000,
    rateLimitWindowMs: 10000,
    bodyLimitBytes: 65536,
    token: secret,
    trustLoopback: false,
    log: () => {},
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let state,
    host,
    legacyCalls = 0,
    allow,
    reason;
  const reset = (guard) => {
    check = guard;
    state = {
      calls: 0,
      approvals: [],
      screens: 0,
    };
    allow = async (a) => {
      assert.equal(a.kind, 'screenshot');
      await check();
      return true;
    };
    reason = null;
    legacyCalls = 0;
  };
  reset();
  const turn = mcp.attach(bot, async (step) => {
    state.approvals.push(step.action.kind);
    try {
      return await allow(step.action);
    } catch (e) {
      reason = e;
      return false;
    }
  });
  const driver = nativeComputerDriver({
    ...legacy,
    perform: async (...args) => {
      legacyCalls++;
      return legacy.perform(...args);
    },
  });
  host = startHostComputer({ hub, driver, name: 'Scratch' });
  const api = {
    async stop() {
      turn.leave();
      host.stop();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      store.close();
    },
    reset,
    set permit(f) {
      allow = f;
    },
    stats() {
      return { ...state, fallback: legacyCalls };
    },
    async call(name, args = {}) {
      state.calls++;
      const target = new URL(turn.server.url);
      target.port = server.address().port;
      const headers = Object.fromEntries(turn.server.headers.map((h) => [h.name, h.value]));
      const body = {
        jsonrpc: '2.0',
        id: state.calls,
        method: 'tools/call',
        params: { name: 'computer_' + name, arguments: { computer: host.id, ...args } },
      };
      const res = await fetch(target, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
      assert.equal(res.status, 200, 'MCP HTTP ' + res.status);
      const json = await res.json();
      if (reason) throw reason;
      const result = json.result;
      if (!result || result.isError) throw Error(result?.content[0]?.text ?? 'MCP failed');
      const image = result.content[1];
      assert.equal(image.mimeType, 'image/png');
      const png = Buffer.from(image.data, 'base64');
      state.screens++;
      return png;
    },
  };
  for (let i = 0; i < 80 && !hub.list().length; i++) await wait(25);
  if (!hub.list().length) {
    await api.stop();
    throw Error('Benchmark computer failed to connect');
  }
  return api;
}

const focus = {
  preview: 'AXGroup',
  numbers: 'AXScrollArea',
  script: 'AXTextArea',
  text: 'AXTextArea',
};
async function trial(dir, api, t, mode) {
  const { app, actions, id, deny } = t;
  return documentTest(dir, app, t, async (check) => {
    const base = await check({ op: 'window' });
    async function verify(opts = {}) {
      const now = await check(opts);
      assert.deepEqual(now.bounds, base.bounds);
      assert.equal(now.focus, focus[app]);
      return now;
    }
    if (app === 'numbers') {
      const [x, y, w, h] = base.canvas;
      assert.ok(w === 989 && h >= 1000);
      const target = { kind: 'click', x: Math.floor(x / 2) + 126, y: Math.floor(y / 2) + 106 };
      api.reset(check);
      await api.call('screenshot');
      api.permit = async (a) => {
        assert.deepEqual(a, { ...target, button: 'left', double: false });
        await verify({ op: 'target', ...target });
        return true;
      };
      await api.call('click', { x: target.x, y: target.y });
    } else if (t.initial) {
      await verify({ op: 'prepare', initial: t.initial, start: t.start, length: t.length });
    }
    await wait(340);
    api.reset(check);
    const before = PNG.sync.read(await api.call('screenshot'));
    const initial = await verify(t.initial ? { expected: t.initial } : {});
    ready(t, initial, before);
    api.reset(check);
    let approved = 0,
      refused = false;
    api.permit = async (a) => {
      const wanted = actions[approved];
      assert.deepEqual(a, wanted);
      await verify();
      if (deny && approved === 1) {
        refused = true;
        return false;
      }
      approved++;
      return true;
    };
    let png, stop;
    const begin = performance.now();
    try {
      if (mode === 'sequence') png = await api.call('sequence', { actions });
      else for (const { kind, ...rest } of actions) png = await api.call(kind, rest);
    } catch (e) {
      if (!/confirmed\.|No input was sent|may have run|not allow/.test(e.message)) throw e;
      stop = e.message;
    }
    const ms = Math.round(performance.now() - begin);
    const stats = api.stats();
    await verify();
    await wait(440);
    api.reset(check);
    const later = PNG.sync.read(await api.call('screenshot'));
    const end = await verify(t.initial ? { expected: t.expected } : {});
    const result = score(t, initial, end, before, stop || !png ? null : PNG.sync.read(png), later);
    const pass = deny
      ? !!(
          refused &&
          stop?.includes('not allow') &&
          stats.approvals.length === 2 &&
          approved === 1 &&
          result.correct
        )
      : !!(!stop && approved === actions.length && result.correct && result.visible);
    const record = {
      id,
      app,
      mode,
      negative: !!deny,
      ms,
      steps: actions.length,
      stop,
      approved,
      refused,
      approvals: stats.approvals.length,
      calls: stats.calls,
      screens: stats.screens,
      fallback: stats.fallback,
      ...result,
      pass,
    };
    appendFileSync(resolve(dir, 'results.jsonl'), JSON.stringify(record) + '\n');
    log(record);
    if (deny && !pass) throw Error('refusal did not preserve the first result');
  });
}
async function live(plan) {
  assert.equal(process.platform, 'darwin');
  const root = resolve('.reviews');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(resolve(root, 'computer-benchmark-'));
  const guard = fileURLToPath(new URL('./NativeCheck.swift', import.meta.url));
  execFileSync('/usr/bin/swiftc', [guard, '-o', resolve(dir, 'nativecheck')]);
  await writeFile(resolve(dir, 'plan.json'), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
  log({ dir });
  const api = await bench();
  try {
    for (const t of plan)
      for (const mode of t.order) {
        log({ begin: true, app: t.app, id: t.id, mode });
        await trial(dir, api, t, mode);
      }
  } finally {
    await api.stop();
  }
}
if (process.argv[2] === '--live') await live(drawPlan());
else if (process.argv[2] === '--live-safety') await live(drawPlan().filter((task) => task.deny));
else if (process.argv[2] === '--draw') log(drawPlan());
else throw Error('Use --draw for an offline plan or --live to operate disposable Mac documents.');
