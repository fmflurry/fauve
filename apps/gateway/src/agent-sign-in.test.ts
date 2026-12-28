import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { knownAgents, privateConfigEnv } from './agent-catalog.js';
import { agentSignIns } from './agent-sign-in.js';

const fakeOpencode = (dir: string): string => {
  const file = path.join(dir, 'opencode');
  writeFileSync(
    file,
    `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const dir = ${JSON.stringify(dir)};
const store = path.join(dir, 'creds.json');
const creds = fs.existsSync(store) ? JSON.parse(fs.readFileSync(store, 'utf8')) : [];
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'argv.log'), args.join(' ') + '\\n');
const save = () => fs.writeFileSync(store, JSON.stringify(creds));
if (args[1] === 'list') {
  const ids = [...new Set(creds.map((c) => c.integrationID))];
  process.stdout.write(JSON.stringify(ids.map((id) => ({
    id,
    name: id,
    connections: creds.filter((c) => c.integrationID === id).map((c) => ({ type: 'credential', id: c.id, method: 'key' })),
  }))));
} else if (args[1] === 'import') {
  const input = fs.readFileSync(0, 'utf8');
  fs.writeFileSync(path.join(dir, 'stdin.json'), input);
  const failing = process.env.FAIL_IMPORT ?? (fs.existsSync(path.join(dir, 'fail')) ? fs.readFileSync(path.join(dir, 'fail'), 'utf8') : '');
  if (failing) {
    process.stderr.write(failing + ' ' + JSON.parse(input)[0].value.key + '\\n');
    process.exit(1);
  }
  creds.push(...JSON.parse(input));
  save();
} else if (args[1] === 'logout') {
  const at = creds.findIndex((c) => c.integrationID === args[3] && c.id === args[4]);
  if (at !== -1) creds.splice(at, 1);
  save();
}
`,
  );
  chmodSync(file, 0o755);
  return file;
};

describe('agent sign-ins', () => {
  let dir: string;
  let root: string;
  let ids: number;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'fauve-sign-in-'));
    root = path.join(dir, 'acp');
    ids = 0;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const signIns = (command: string | null = fakeOpencode(dir)) =>
    agentSignIns({
      entries: knownAgents,
      resolve: () => command,
      root,
      privateEnv: privateConfigEnv,
      ids: () => `cred_fauve_${++ids}`,
    });

  const goSignedIn = (signedIn: boolean) => ({
    kind: 'ok',
    signIns: [
      { id: 'opencode-go', label: 'OpenCode Go', signedIn, keyUrl: 'https://opencode.ai/go' },
    ],
  });

  it('signs in to OpenCode Go with the key on stdin, then drops the older credential', async () => {
    writeFileSync(
      path.join(dir, 'creds.json'),
      JSON.stringify([
        { id: 'cred_old', integrationID: 'opencode-go', value: { type: 'key', key: 'k' } },
      ]),
    );
    const catalog = signIns();
    expect(await catalog.list('opencode')).toEqual(goSignedIn(true));
    expect(await catalog.signIn('opencode', 'opencode-go', 'demo-token-11111')).toEqual(
      goSignedIn(true),
    );
    expect(JSON.parse(readFileSync(path.join(dir, 'stdin.json'), 'utf8'))).toEqual([
      {
        id: 'cred_fauve_1',
        integrationID: 'opencode-go',
        label: 'OpenCode Go',
        active: true,
        value: { type: 'key', key: 'demo-token-11111' },
      },
    ]);
    const creds = JSON.parse(readFileSync(path.join(dir, 'creds.json'), 'utf8')) as {
      id: string;
    }[];
    expect(creds.map((cred) => cred.id)).toEqual(['cred_fauve_1']);
    const argv = readFileSync(path.join(dir, 'argv.log'), 'utf8');
    expect(argv).not.toContain('sk-live');
    expect(argv.trim().split('\n')).toEqual([
      'auth list --standalone --format json',
      'auth list --standalone --format json',
      'auth import --standalone',
      'auth logout --standalone opencode-go cred_old',
      'auth list --standalone --format json',
    ]);
  });

  it('lists an agent signed out, and an agent with no accounts as none', async () => {
    const catalog = signIns();
    expect(await catalog.list('opencode')).toEqual(goSignedIn(false));
    expect(await catalog.list('claude')).toEqual({ kind: 'ok', signIns: [] });
    expect(await catalog.list('rogue')).toEqual({ kind: 'unknown' });
    expect(await catalog.signIn('opencode', 'anthropic', 'demo-token-11111')).toEqual({
      kind: 'unknown',
    });
    expect(await catalog.signIn('claude', 'opencode-go', 'demo-token-11111')).toEqual({
      kind: 'unknown',
    });
  });

  it('keeps the old credential when the import fails, and never repeats the key', async () => {
    writeFileSync(
      path.join(dir, 'creds.json'),
      JSON.stringify([
        { id: 'cred_old', integrationID: 'opencode-go', value: { type: 'key', key: 'k' } },
      ]),
    );
    writeFileSync(path.join(dir, 'fail'), 'Invalid credential');
    const outcome = await signIns().signIn('opencode', 'opencode-go', 'demo-token-11111');
    expect(outcome).toEqual({ kind: 'failed', message: 'Invalid credential ***' });
    const creds = JSON.parse(readFileSync(path.join(dir, 'creds.json'), 'utf8')) as {
      id: string;
    }[];
    expect(creds.map((cred) => cred.id)).toEqual(['cred_old']);
  });

  it('says the agent is not on the PATH when its command cannot be found', async () => {
    const missing = { kind: 'failed', message: "opencode is not on the gateway's PATH" };
    expect(await signIns(null).list('opencode')).toEqual(missing);
    expect(await signIns(null).signIn('opencode', 'opencode-go', 'demo-token-11111')).toEqual(
      missing,
    );
  });
});
