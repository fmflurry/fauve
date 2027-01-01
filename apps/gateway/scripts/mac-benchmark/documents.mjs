import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { unlink, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { csv } from './grid.mjs';
import { pdf } from './folio.mjs';

const apps = {
  preview: ['/System/Applications/Preview', 'pdf'],
  numbers: ['/Applications/Numbers', 'csv'],
  script: ['/System/Applications/Utilities/Script Editor', 'applescript'],
  text: ['/System/Applications/TextEdit', 'rtf'],
};
export async function documentTest(dir, app, task, run) {
  const [path, ext] = apps[app];
  const token = 'FauveTest-' + randomUUID().slice(0, 12);
  const file = resolve(dir, token + '.' + ext);
  const guard = spawn(resolve(dir, 'nativecheck'), [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: guard.stdout })[Symbol.asyncIterator]();
  async function check(opts = {}) {
    guard.stdin.write(JSON.stringify({ ...opts, app, file, token }) + '\n');
    const line = await lines.next();
    assert.ok(!line.done, 'guard failed');
    const status = JSON.parse(line.value);
    if (status.error) throw Error(status.error);
    return status;
  }
  let matched = false;
  const errors = [];
  let result;
  try {
    assert.ok((await check({ op: 'free' })).free, 'app already active');
    assert.ok((await check({ op: 'probe' })).capture);
    const source =
      ext === 'pdf'
        ? pdf(task)
        : ext === 'csv'
          ? csv(task)
          : ext === 'rtf'
            ? '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Menlo;}}\\f0\\fs52 ' + task.initial + '}'
            : task.initial;
    await writeFile(file, source, { flag: 'wx' });
    execFileSync('/usr/bin/open', [
      '-n',
      '-a',
      path + '.app',
      file,
      '--args',
      '-ApplePersistenceIgnoreState',
      'YES',
      '-NSQuitAlwaysKeepsWindows',
      'NO',
    ]);
    for (let i = 0; i < 50; i++) {
      await wait(160);
      try {
        await check({ op: 'window' });
        matched = true;
        break;
      } catch (e) {
        if (i === 49) throw e;
      }
    }
    await wait(app === 'numbers' ? 1600 : 400);
    result = await run(check);
  } catch (error) {
    errors.push(error);
  }
  try {
    if (matched) {
      const state = await check({ op: 'window' });
      if (state.edited && task.initial) {
        await check({ op: 'save' });
        await wait(480);
      }
      await check({ op: 'finish' });
      for (let i = 0; i < 40; i++) {
        await wait(100);
        if ((await check({ op: 'free' })).free) {
          await unlink(file);
          break;
        }
        if (i === 39) throw Error('test app still open');
      }
    }
  } catch (error) {
    errors.push(error);
  } finally {
    guard.stdin.end();
  }
  if (errors.length > 1)
    throw new globalThis.AggregateError(errors, 'Trial and cleanup both failed');
  if (errors.length) throw errors[0];
  return result;
}
