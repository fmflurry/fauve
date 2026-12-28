import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  openCodeServiceFile,
  parseOpenCodeService,
  readOpenCodeService,
} from './opencode-service.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-opencode-service-'));

function writeService(stateHome: string, body: string): void {
  mkdirSync(path.join(stateHome, 'opencode'), { recursive: true });
  writeFileSync(path.join(stateHome, 'opencode', 'service.json'), body);
}

describe('OpenCode service file', () => {
  it('reads the id, pid, address, and password OpenCode writes', () => {
    expect(
      parseOpenCodeService(
        JSON.stringify({
          id: 'test-service-id',
          version: '2.4.1',
          url: 'http://127.0.0.1:4098',
          pid: 101,
          password: 'test-only-service-password',
        }),
      ),
    ).toEqual({
      id: 'test-service-id',
      pid: 101,
      url: 'http://127.0.0.1:4098',
      password: 'test-only-service-password',
    });
  });

  it('refuses a broken file, a missing process, and an address that is not http', () => {
    expect(parseOpenCodeService('not json')).toBeNull();
    expect(parseOpenCodeService('[]')).toBeNull();
    expect(
      parseOpenCodeService(JSON.stringify({ id: 'a', url: 'http://127.0.0.1:1', password: 'p' })),
    ).toBeNull();
    expect(
      parseOpenCodeService(
        JSON.stringify({ id: 'a', pid: 1, url: 'file:///etc/passwd', password: 'p' }),
      ),
    ).toBeNull();
    expect(
      parseOpenCodeService(
        JSON.stringify({ id: 'a', pid: 1, url: 'http://127.0.0.1:1', password: '' }),
      ),
    ).toBeNull();
  });

  it('reads from XDG_STATE_HOME, else the XDG default under the home folder', () => {
    expect(openCodeServiceFile({ XDG_STATE_HOME: '/state', HOME: '/home/dev-user' })).toBe(
      path.join('/state', 'opencode', 'service.json'),
    );
    expect(openCodeServiceFile({ HOME: '/home/dev-user' })).toBe(
      path.join('/home/dev-user', '.local', 'state', 'opencode', 'service.json'),
    );
  });

  it('returns null when the file is absent, and the service once it exists', async () => {
    const stateHome = mkdtempSync(path.join(scratch, 'state-'));
    expect(await readOpenCodeService({ XDG_STATE_HOME: stateHome, HOME: scratch })).toBeNull();
    writeService(
      stateHome,
      JSON.stringify({
        id: 'svc_1',
        pid: 99,
        url: 'http://127.0.0.1:4096',
        password: 'secret',
      }),
    );
    expect(await readOpenCodeService({ XDG_STATE_HOME: stateHome, HOME: scratch })).toEqual({
      id: 'svc_1',
      pid: 99,
      url: 'http://127.0.0.1:4096',
      password: 'secret',
    });
    rmSync(stateHome, { recursive: true, force: true });
  });
});
