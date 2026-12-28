import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { samplePng } from './computer.js';
import { createOsComputerDriver, planComputerCommands, runProcess } from './computer-os.js';

describe('operating system computer driver', () => {
  it('plans free tools and never a shell', () => {
    const darwin = planComputerCommands(
      'darwin',
      { kind: 'mouse_click', x: 8, y: 9, button: 'left' },
      '/tmp/shot.png',
    );
    const linux = planComputerCommands('linux', { kind: 'key_type', text: 'hi' }, '/tmp/shot.png');
    expect(darwin.at(-1)).toEqual({ file: 'screencapture', args: ['-x', '/tmp/shot.png'] });
    expect(linux[0]).toEqual({ file: 'xdotool', args: ['type', '--', 'hi'] });
    expect(linux.at(-1)).toEqual({ file: 'import', args: ['-window', 'root', '/tmp/shot.png'] });
    expect(darwin.some((step) => step.file === 'sh' || step.args.includes('-c'))).toBe(false);
    expect(linux.some((step) => step.file === 'sh' || step.args.includes('-c'))).toBe(false);
    const script = darwin[0]?.args.at(-1) ?? '';
    expect(script).toContain('8');
    expect(script).toContain('9');
    expect(script).not.toContain('sh -c');
    const letter = planComputerCommands('darwin', { kind: 'key_press', key: 'a' }, '/tmp/shot.png');
    expect(letter[0]?.args.at(-1)).toContain(JSON.stringify('a'));
    const named = planComputerCommands(
      'darwin',
      { kind: 'key_press', key: 'Return' },
      '/tmp/shot.png',
    );
    expect(named[0]?.args.at(-1)).toContain('36');
    const right = planComputerCommands(
      'linux',
      { kind: 'mouse_click', x: 1, y: 2, button: 'right' },
      '/tmp/shot.png',
    );
    expect(right[0]).toEqual({ file: 'xdotool', args: ['mousemove', '1', '2', 'click', '3'] });
    const moved = planComputerCommands(
      'linux',
      { kind: 'mouse_move', x: 4, y: 5 },
      '/tmp/shot.png',
    );
    expect(moved[0]).toEqual({ file: 'xdotool', args: ['mousemove', '4', '5'] });
  });

  it('reads the screenshot the runner writes and hides a missing tool', async () => {
    const driver = createOsComputerDriver('linux', async (file, args) => {
      if (file === 'import') {
        await writeFile(args.at(-1) ?? '', samplePng);
        return { code: 0, stderr: '' };
      }
      return { code: 0, stderr: '' };
    });
    const shot = await driver.perform({ kind: 'screenshot' });
    expect(shot.equals(samplePng)).toBe(true);
    const missing = createOsComputerDriver('darwin', async () => ({
      code: 127,
      stderr: 'secret detail',
    }));
    await expect(missing.perform({ kind: 'screenshot' })).rejects.toThrow(
      'The computer driver is unavailable',
    );
  });

  it('runs a process without a shell', async () => {
    const ok = await runProcess(process.execPath, ['-e', 'process.exit(0)']);
    expect(ok.code).toBe(0);
    const missing = await runProcess('fauve-missing-computer-tool', []);
    expect(missing.code).toBe(127);
  });
});
