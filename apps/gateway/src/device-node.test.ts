import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { performLocalCommand, runDeviceNodeOnce } from './device-node.js';

const deviceId = '11111111-2222-4333-8444-555555555555';

describe('device node', () => {
  it('writes a sandbox file on this device and does not shell out', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'fauve-node-'));
    expect(
      await performLocalCommand({
        root,
        deviceId,
        botId: deviceId,
        content: '/do write_file notes/hello.txt hi',
      }),
    ).toEqual({ result: 'Wrote notes/hello.txt on this device.', screenshot: null });
    expect(await readFile(path.join(root, deviceId, 'notes/hello.txt'), 'utf8')).toBe('hi');
    expect(
      await performLocalCommand({
        root,
        deviceId,
        botId: deviceId,
        content: '/do write_file ../x hi',
      }),
    ).toEqual({ result: 'Path must stay inside the agent sandbox', screenshot: null });
    expect(await performLocalCommand({ root, deviceId, botId: deviceId, content: 'ping' })).toEqual(
      { result: 'Ran locally: ping', screenshot: null },
    );
    expect(await readFile(path.join(root, deviceId, 'local.txt'), 'utf8')).toBe('ping');
    expect(
      (await performLocalCommand({ root, deviceId, botId: deviceId, content: '/do nope' })).result,
    ).toMatch(/Usage/);
    const clicked = await performLocalCommand({
      root,
      deviceId,
      botId: deviceId,
      content: '/do browser_click Go',
    });
    expect(clicked.result).toBe('Clicked Go on this device.');
    expect(clicked.screenshot?.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(
      (
        await performLocalCommand({
          root,
          deviceId,
          botId: deviceId,
          content: '/do mouse_move 10 20',
        })
      ).result,
    ).toBe('Moved the pointer to 10,20.');
    expect(
      (await performLocalCommand({ root, deviceId, botId: deviceId, content: '/do key_press a' }))
        .result,
    ).toBe('Pressed a.');
    expect(
      (await performLocalCommand({ root, deviceId, botId: deviceId, content: '/do key_type hi' }))
        .result,
    ).toBe('Typed 2 characters.');
    const failed = await performLocalCommand({
      root,
      deviceId,
      botId: deviceId,
      content: '/do screenshot',
      computer: {
        async perform() {
          throw new Error('The computer driver is unavailable');
        },
      },
    });
    expect(failed).toEqual({ result: 'The computer driver is unavailable', screenshot: null });
    await rm(root, { recursive: true, force: true });
  });

  it('heartbeats, runs each pending command, and posts the result', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/heartbeat')) {
        return Response.json({ id: deviceId });
      }
      if (url.endsWith('/commands') && (init?.method ?? 'GET') === 'GET') {
        return Response.json({
          commands: [
            { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', content: 'ping' },
            { id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', content: 'again' },
          ],
        });
      }
      return Response.json({ ok: true });
    };
    const ran = await runDeviceNodeOnce({
      baseUrl: 'http://127.0.0.1:4937/',
      token: 'abc',
      deviceId,
      root: '/tmp/unused-node',
      fetchImpl,
    });
    expect(ran).toBe(2);
    expect(calls).toEqual([
      'POST http://127.0.0.1:4937/v1/devices/11111111-2222-4333-8444-555555555555/heartbeat',
      'GET http://127.0.0.1:4937/v1/devices/11111111-2222-4333-8444-555555555555/commands',
      'POST http://127.0.0.1:4937/v1/devices/11111111-2222-4333-8444-555555555555/commands/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      'POST http://127.0.0.1:4937/v1/devices/11111111-2222-4333-8444-555555555555/commands/bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
    ]);
  });

  it('fails closed when the gateway rejects the node', async () => {
    const fetchImpl: typeof fetch = async () => Response.json({ error: 'no' }, { status: 401 });
    await expect(
      runDeviceNodeOnce({
        baseUrl: 'http://127.0.0.1:4937',
        token: 'abc',
        deviceId,
        root: '/tmp/unused-node',
        fetchImpl,
      }),
    ).rejects.toThrow('Device heartbeat failed');
    const badList: typeof fetch = async (input) => {
      if (String(input).endsWith('/heartbeat')) {
        return Response.json({ ok: true });
      }
      return Response.json({ commands: 'no' });
    };
    await expect(
      runDeviceNodeOnce({
        baseUrl: 'http://127.0.0.1:4937',
        token: 'abc',
        deviceId,
        root: '/tmp/unused-node',
        fetchImpl: badList,
      }),
    ).rejects.toThrow('Device commands failed');
  });
});
