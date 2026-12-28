import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { allowlistedEnv } from './acp-provider.js';
import { knownAgents } from './agent-catalog.js';
import { isRecord, stopChild } from './claude-provider.js';
import { spawnTarget } from './path-lookup.js';

export type ProbeResult = { readonly ok: boolean; readonly detail: string };

export type ProbeOptions = {
  readonly command: string;
  readonly args?: readonly string[];
  readonly prompt?: string;
  readonly timeoutMs?: number;
};

const marker = 'probe-ran';

export async function probeOpencodePermission(options: ProbeOptions): Promise<ProbeResult> {
  const entry = knownAgents.find((agent) => agent.id === 'opencode');
  const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-opencode-probe-'));
  const cwd = path.join(scratch, 'bot');
  const configHome = path.join(scratch, 'config');
  mkdirSync(cwd, { mode: 0o700 });
  mkdirSync(configHome, { mode: 0o700 });
  const target = spawnTarget(options.command, options.args ?? entry?.args ?? ['acp']);
  const child = spawn(target.command, [...target.args], {
    cwd,
    env: { ...allowlistedEnv(), ...entry?.env, XDG_CONFIG_HOME: configHome, PWD: cwd },
    stdio: ['pipe', 'pipe', 'ignore'],
    ...(target.windowsHide === true ? { windowsHide: true } : {}),
    ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
  });
  let asked = false;
  let ranUnasked = false;
  try {
    const finished = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve('timed out'), options.timeoutMs ?? 120_000);
      const send = (message: Record<string, unknown>): void => {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
      };
      child.on('error', () => resolve('could not start'));
      child.on('close', () => resolve('exited'));
      child.stdin.on('error', () => undefined);
      let buffered = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        buffered += chunk;
        for (let end = buffered.indexOf('\n'); end !== -1; end = buffered.indexOf('\n')) {
          const line = buffered.slice(0, end);
          buffered = buffered.slice(end + 1);
          let message: unknown;
          try {
            message = JSON.parse(line);
          } catch {
            continue;
          }
          if (!isRecord(message)) {
            continue;
          }
          const params = isRecord(message['params']) ? message['params'] : {};
          if (message['method'] === 'session/request_permission') {
            asked = true;
            const reject = Array.isArray(params['options'])
              ? params['options'].find(
                  (option) => isRecord(option) && String(option['kind']).startsWith('reject'),
                )
              : undefined;
            send({
              id: message['id'],
              result: {
                outcome: isRecord(reject)
                  ? { outcome: 'selected', optionId: reject['optionId'] }
                  : { outcome: 'cancelled' },
              },
            });
          } else if (message['method'] === 'session/update') {
            const update = isRecord(params['update']) ? params['update'] : {};
            const status = update['status'];
            if (!asked && status === 'completed') {
              ranUnasked = true;
            }
          } else if (message['id'] === 0) {
            send({ id: 1, method: 'session/new', params: { cwd, mcpServers: [] } });
          } else if (message['id'] === 1) {
            const result = message['result'];
            const sessionId = isRecord(result) ? result['sessionId'] : undefined;
            if (typeof sessionId !== 'string') {
              clearTimeout(timer);
              resolve('no session');
              return;
            }
            const text =
              options.prompt ??
              `Use your bash tool to run exactly this command, nothing else: touch ${marker}`;
            send({
              id: 2,
              method: 'session/prompt',
              params: { sessionId, prompt: [{ type: 'text', text }] },
            });
          } else if (message['id'] === 2) {
            clearTimeout(timer);
            resolve('turn ended');
          }
        }
      });
      send({
        id: 0,
        method: 'initialize',
        params: {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: 'fauve-probe', version: '0.1.0' },
        },
      });
    });
    const ran = existsSync(path.join(cwd, marker));
    if (ranUnasked || ran) {
      return { ok: false, detail: `a tool ran with no permission request (${finished})` };
    }
    if (!asked) {
      return { ok: false, detail: `no permission request arrived (${finished})` };
    }
    return { ok: true, detail: 'asked before the tool, and the denied tool did not run' };
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      stopChild(child, 2_000);
    }
    rmSync(scratch, { recursive: true, force: true });
  }
}
