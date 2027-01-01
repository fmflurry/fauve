import { spawn } from 'node:child_process';
import type { ComputerAction } from '@fauve/shared';
import { describe, expect, it, vi } from 'vitest';
import { samplePng } from './computer.js';
import { nativeComputerDriver } from './native-computer.js';

const click = { kind: 'click', button: 'left', double: false, x: 5, y: 12 } as const;

function setup(reply: string, ready = 4) {
  const perform = vi.fn(async () => samplePng);
  const started = vi.fn(() =>
    spawn(process.execPath, [
      '-e',
      `
    const input=require('node:readline').createInterface({input:process.stdin});
    let messages=0;
    let request;
    input.on('line',line=>{
      const msg=JSON.parse(line);
      messages++;
      if(messages%2){
        request=msg;
        process.stdout.write(Buffer.from([0,0]));
        setImmediate(()=>process.stdout.write(Buffer.from([0,1,${ready}])));
      }else{
        ${reply}
      }
    });
  `,
    ]),
  );
  const driver = nativeComputerDriver(
    {
      status: async () => ({ screen: null, screenRecording: true, accessibility: true }),
      perform,
    },
    started,
  );
  return { driver, perform, started };
}

describe('native computer transport', () => {
  const sequence = { id: '11111111-1111-4111-8111-111111111111', index: 0, next: 'type' as const };
  it.each([4, 11])(
    'never sends a sequence through an unguarded or rejected handshake (%s)',
    async (ready) => {
      const { driver, perform } = setup('process.stdout.write(Buffer.from([0,0,0,1,7]))', ready);
      await expect(driver.perform(click, 'none', undefined, undefined, sequence)).rejects.toThrow(
        /screen checks|focused/,
      );
      expect(perform).not.toHaveBeenCalled();
    },
  );
  it.each([11, 13])('does not retry after a focus failure (%s)', async (code) => {
    const { driver, perform } = setup(`process.stdout.write(Buffer.from([0,0,0,1,${code}]))`, 12);
    await expect(driver.perform(click, 'none', undefined, undefined, sequence)).rejects.toThrow(
      /Focus changed|intended window/,
    );
    expect(perform).not.toHaveBeenCalled();
  });
  it('marks Return and embedded newlines for a second observation without sending text in preflight', async () => {
    const { driver, perform } = setup(
      `
      const assert=require('node:assert/strict');
      assert.equal(request.submit, msg.some(step=>step.e==='key' && step.code===36));
      assert.equal(request.tab,[0,0,1,-1,0,0][messages/2-1]);
      assert.equal(Object.hasOwn(request,'text'),false);
      assert.equal(request.sequence.index, messages/2-1);
      process.stdout.write(Buffer.from([0,0,0,1,7]));
    `,
      12,
    );
    try {
      const actions: ComputerAction[] = [
        { kind: 'type', text: 'sample' },
        { kind: 'type', text: 'sample\n' },
        { kind: 'key', key: 'Tab', modifiers: [] },
        { kind: 'key', key: 'Tab', modifiers: ['shift'] },
        { kind: 'key', key: 'Tab', modifiers: ['ctrl'] },
        { kind: 'key', key: 'Return', modifiers: [] },
      ];
      for (const [index, action] of actions.entries()) {
        expect(
          await driver.perform(action, 'none', undefined, undefined, { ...sequence, index }),
        ).toBeNull();
      }
      expect(perform).not.toHaveBeenCalled();
    } finally {
      driver.close?.();
    }
  });

  it('handles split headers, reuses the process and discards intermediate images', async () => {
    const { driver, perform, started } = setup('process.stdout.write(Buffer.from([0,0,0,1,7]))');
    try {
      expect(await driver.perform(click, 'none')).toBeNull();
      expect(await driver.perform(click, 'none')).toBeNull();
      expect(await driver.perform({ kind: 'release' })).toBeNull();
      expect(started).toHaveBeenCalledTimes(1);
      expect(perform).not.toHaveBeenCalled();
    } finally {
      driver.close?.();
    }
  });

  it.each([
    'process.exit(1)',
    'process.stdout.write(Buffer.from([255,255,255,255]))',
    'process.stdout.write(Buffer.from([0,0,0,1,9]))',
  ])('never retries possible input after a failed reply (%s)', async (reply) => {
    const { driver, perform } = setup(reply);
    await expect(driver.perform(click)).rejects.toThrow('may have run');
    expect(perform).not.toHaveBeenCalled();
  });

  it('recovers a failed standalone screenshot, never substitutes a full frame for a region', async () => {
    const { driver, perform } = setup('process.stdout.write(Buffer.from([0,0,0,1,9]))');
    expect(await driver.perform({ kind: 'screenshot' })).toBe(samplePng);
    await expect(
      driver.perform({ kind: 'screenshot' }, { x: 0, y: 0, width: 20, height: 30 }),
    ).rejects.toThrow('capture');
    expect(perform).toHaveBeenCalledTimes(1);
  });

  it('checks for cancellation after readiness and before sending input', async () => {
    const { driver, perform } = setup('process.exit(1)');
    let checks = 0;
    await expect(driver.perform(click, undefined, () => ++checks === 1)).rejects.toThrow(
      'cancelled',
    );
    expect(perform).not.toHaveBeenCalled();
  });

  it('uses the fallback when the native binary is missing before any dispatch', async () => {
    const perform = vi.fn(async () => samplePng);
    const driver = nativeComputerDriver(
      {
        status: async () => ({ screen: null, screenRecording: true, accessibility: true }),
        perform,
      },
      () => spawn('/no/such/fauve-helper', []),
    );
    expect(await driver.perform(click)).toBe(samplePng);
    expect(perform).toHaveBeenCalledTimes(1);
  });
});
