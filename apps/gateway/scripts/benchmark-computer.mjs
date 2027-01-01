import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { PNG } from 'pngjs';
import { createComputerMcp } from '../dist/computer-mcp.js';
import { createComputerHub } from '../dist/computers.js';
import { createMacHostDriver, runHostCommand, startHostComputer } from '../dist/host-computer.js';
import { nativeComputerDriver } from '../dist/native-computer.js';

const rounds = Number(process.argv[2] ?? 15);
const baseline = process.argv[3] && resolve(process.argv[3]);
const current = { createComputerHub, createComputerMcp, startHostComputer };
assert.ok(process.platform === 'darwin' && Number.isInteger(rounds) && rounds > 0);
const helper = fileURLToPath(new URL('../dist/live-desktop', import.meta.url));
const sample = fileURLToPath(
  new URL('../../../assets/brand/tour/briefing.en.jpg', import.meta.url),
);
const dir = await mkdtemp(join(tmpdir(), 'fauve-benchmark-'));
const fixture = join(dir, 'display.png');
const settlingTest = join(dir, 'settling-test');
const status = { screenRecording: true, accessibility: true, width: 2560, height: 1440 };
const actions = [
  { kind: 'click', x: 300, y: 180 },
  { kind: 'type', text: 'sample input' },
  { kind: 'key', key: 'Return' },
];
const ok = { code: 0, stdout: '', stderr: '' };

async function checked(file, args, stdin) {
  const r = await runHostCommand(file, args, stdin);
  assert.equal(r.code, 0, r.stderr);
  return r;
}

async function simulate(file, args, stdin) {
  if (file === '/usr/bin/osascript' && args[4] === 'status') {
    await checked(file, ['-l', 'JavaScript', '-e', args[3], 'status']);
    return { ...ok, stdout: JSON.stringify(status) };
  }
  if (file === '/usr/bin/osascript' && args[4] === 'input') {
    const reply = await checked(file, ['-l', 'JavaScript', '-e', args[3], 'check'], stdin);
    const steps = JSON.parse(stdin);
    assert.equal(JSON.parse(reply.stdout).length, steps.length);
    for (const step of steps) await pause(step.e === 'text' ? 20 : 30);
    return ok;
  }
  if (file === '/usr/sbin/screencapture') {
    await copyFile(fixture, args.at(-1));
    return ok;
  }
  if (file === '/usr/bin/sips') return checked(file, args);
  throw new Error('Unexpected driver operation');
}

async function measure(label, driver, sequence, runtime = current) {
  const timings = channel('fauve.computer');
  const commandMs = new Map(actions.map(({ kind }) => [kind, []]));
  const record = ({ stage, action, ms }) => {
    if (stage === 'command') commandMs.get(action)?.push(ms);
  };
  const hub = runtime.createComputerHub();
  const host = runtime.startHostComputer({ hub, driver, name: 'Fixture' });
  const bot = randomUUID();
  const mcp = runtime.createComputerMcp(hub, 'http://127.0.0.1');
  const approved = [];
  const turn = mcp.attach(bot, async (step) => {
    approved.push(step.action.kind);
    return true;
  });
  const call = async (name, args) => {
    const response = await mcp.answer(
      bot,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'computer_' + name, arguments: { computer: host.id, ...args } },
      },
      turn.turn,
    );
    const result = JSON.parse(JSON.stringify(response)).result;
    assert.equal(result.isError, false, result.content[0].text);
    assert.equal(result.content[1].mimeType, 'image/png');
    return Buffer.from(result.content[1].data, 'base64');
  };
  timings.subscribe(record);
  try {
    for (let i = 0; i < 200 && !hub.list().length; i++) await pause(10);
    const times = [];
    let cold, bytes, pixels;
    for (let round = 0; round <= rounds; round++) {
      const images = [];
      const start = performance.now();
      if (sequence) images.push(await call('sequence', { actions }));
      else for (const { kind, ...rest } of actions) images.push(await call(kind, rest));
      const ms = performance.now() - start;
      if (!round) cold = ms;
      else times.push(ms);
      assert.deepEqual(
        approved.splice(0),
        actions.map((a) => a.kind),
      );
      for (const image of images) {
        const { width, height, data } = PNG.sync.read(image);
        assert.deepEqual([width, height], [1280, 720]);
        pixels ??= data;
        assert.ok(pixels.equals(data), 'A repeated fixture produced different pixels');
      }
      bytes = images.reduce((sum, image) => sum + image.length, 0);
    }
    if (sequence) {
      const crop = PNG.sync.read(await call('region', { x: 150, y: 90, width: 40, height: 30 }));
      assert.deepEqual([crop.width, crop.height], [80, 60]);
      assert.deepEqual([...crop.data.subarray(0, 4)], [255, 0, 0, 255]);
      assert.deepEqual([...crop.data.subarray(-4)], [0, 255, 0, 255]);
    }
    times.sort((a, b) => a - b);
    const q = (p) => Math.round(times[Math.ceil(times.length * p) - 1]);
    const warmCommandMedianMs = {};
    for (const [kind, samples] of runtime === current ? commandMs : []) {
      assert.equal(samples.length, rounds + 1);
      samples.shift();
      samples.sort((a, b) => a - b);
      warmCommandMedianMs[kind] = Math.round(samples[Math.ceil(rounds * 0.5) - 1]);
    }
    process.stdout.write(
      JSON.stringify({
        label,
        rounds,
        coldMs: Math.round(cold),
        warmMedianMs: q(0.5),
        warmP95Ms: q(0.95),
        pngBytes: bytes,
        warmCommandMedianMs,
      }) + '\n',
    );
    return pixels;
  } finally {
    timings.unsubscribe(record);
    turn.leave();
    host.stop();
  }
}

try {
  await checked('/usr/bin/clang', [
    '-fobjc-arc',
    '-O2',
    '-framework',
    'Foundation',
    '-framework',
    'AppKit',
    '-framework',
    'ApplicationServices',
    '-framework',
    'CoreGraphics',
    '-framework',
    'CoreImage',
    '-framework',
    'ScreenCaptureKit',
    fileURLToPath(new URL('../native/StillCapture.test.m', import.meta.url)),
    '-o',
    settlingTest,
  ]);
  await checked(settlingTest, []);
  process.stdout.write(
    'Passed delayed, unchanged, animated, missing frame and crop bounds checks.\n',
  );
  await checked('/usr/bin/sips', [
    '-s',
    'format',
    'png',
    '-z',
    '1440',
    '2560',
    sample,
    '--out',
    fixture,
  ]);
  const png = PNG.sync.read(await readFile(fixture));
  png.data.set([255, 0, 0, 255], (180 * png.width + 300) * 4);
  png.data.set([0, 255, 0, 255], (239 * png.width + 379) * 4);
  await writeFile(fixture, PNG.sync.write(png));
  const native = () =>
    nativeComputerDriver(
      {
        status: async () => ({ ...status, screen: { width: 1280, height: 720 } }),
        perform: async () => {
          throw new Error('Native fixture unavailable');
        },
      },
      () => spawn(helper, ['--computer-fixture', fixture]),
    );
  const resized = native();
  await assert.rejects(
    resized.perform(actions[0], 'none', () => true, { width: 900, height: 720 }),
    /display changed/,
  );
  process.stdout.write(
    'Simulated input and a changed, stable fixture. No desktop capture, model, approval wait or WAN.\n',
  );
  const sequence = await measure('native sequence', native(), true);
  const single = await measure('native individual', native(), false);
  assert.ok(sequence.equals(single));
  const legacy = await measure('legacy individual', createMacHostDriver({ exec: simulate }), false);
  if (baseline) {
    const previous = await import(join(baseline, 'host-computer.js'));
    const original = await measure(
      'original individual',
      previous.createMacHostDriver({ exec: simulate }),
      false,
      {
        startHostComputer: previous.startHostComputer,
        createComputerHub: (await import(join(baseline, 'computers.js'))).createComputerHub,
        createComputerMcp: (await import(join(baseline, 'computer-mcp.js'))).createComputerMcp,
      },
    );
    assert.ok(legacy.equals(original));
  }
  const error = single.reduce((total, byte, i) => total + Math.abs(byte - legacy[i]), 0);
  process.stdout.write(JSON.stringify({ meanAbsoluteRgbaError: error / single.length }) + '\n');
} finally {
  await rm(dir, { recursive: true, force: true });
}
