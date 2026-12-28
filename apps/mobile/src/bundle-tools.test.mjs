import { createRequire } from 'node:module';
import process from 'node:process';
import { describe, expect, it } from 'vitest';

const resolveFrom = (name, parent) => createRequire(parent).resolve(name);

describe('the tools that bundle the iPhone app', () => {
  it('can start a program, as the Hermes step of bundle:ios does', async () => {
    const expo = resolveFrom('expo/package.json', import.meta.url);
    const metroConfig = resolveFrom('@expo/metro-config', expo);
    const spawnAsync = createRequire(metroConfig)('@expo/spawn-async');

    const program = 'process.stdout.write(String(6 * 7))';
    const { stdout } = await spawnAsync(process.execPath, ['-e', program]);

    expect(stdout).toBe('42');
  });
});
