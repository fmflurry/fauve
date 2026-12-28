import { spawn, type SpawnOptions } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentSignedOutError, LastingProviderError } from './provider-retry.js';
import { describe, expect, it, vi } from 'vitest';
import { botIntro, type ModelChunk } from './echo-provider.js';
import { statusInstruction } from './activity-status.js';
import { toolBatchingInstruction } from './tool-batch.js';
import {
  interfaceInstruction,
  chatContentInstruction,
  verifyInstruction,
  learnSkillInstruction,
  manualInstruction,
  memoryInstruction,
  deviceOriginInstruction,
} from './model-context.js';
import {
  ClaudeCodeModelProvider,
  claudeTranscript,
  parseClaudeLine,
  prepareFauveHome,
  preparePrivateDir,
  printable,
} from './claude-provider.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-claude.mjs', import.meta.url));

const fakeSpawn: typeof spawn = ((_command: string, args: readonly string[], options: object) =>
  spawn(process.execPath, [fixture, ...args], options)) as typeof spawn;

function provider(): ClaudeCodeModelProvider {
  return new ClaudeCodeModelProvider({
    command: 'claude',
    model: 'sonnet',
    effort: 'medium',
    cwd: process.cwd(),
    spawnImpl: fakeSpawn,
  });
}

async function collect(stream: AsyncIterable<ModelChunk>): Promise<string> {
  let text = '';
  for await (const chunk of stream) {
    text += typeof chunk === 'string' ? chunk : '';
  }
  return text;
}

describe('claude code provider', () => {
  it('reads text deltas and flags a failed result', () => {
    expect(
      parseClaudeLine(
        JSON.stringify({
          type: 'stream_event',
          event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } },
        }),
      ),
    ).toEqual({ kind: 'text', text: 'Hi' });
    expect(
      parseClaudeLine(
        JSON.stringify({
          type: 'stream_event',
          event: { type: 'content_block_start', content_block: { type: 'thinking' } },
        }),
      ),
    ).toEqual({ kind: 'thinking' });
    expect(
      parseClaudeLine(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } })),
    ).toEqual({ kind: 'thinking' });
    expect(
      parseClaudeLine(
        JSON.stringify({
          type: 'stream_event',
          event: { type: 'content_block_start', content_block: { type: 'text' } },
        }),
      ),
    ).toEqual({ kind: 'other' });
    expect(parseClaudeLine(JSON.stringify({ type: 'result', is_error: true }))).toEqual({
      kind: 'error',
      signedOut: false,
    });
    expect(parseClaudeLine(JSON.stringify({ type: 'system', subtype: 'init' }))).toEqual({
      kind: 'other',
    });
    expect(parseClaudeLine('not json')).toEqual({ kind: 'other' });
  });

  it('sends one message as is and a longer chat as a transcript', () => {
    expect(claudeTranscript([{ role: 'user', content: 'hello' }])).toBe('hello');
    expect(
      claudeTranscript([
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
        { role: 'user', content: 'how are you?' },
      ]),
    ).toBe(
      'Conversation so far:\n\nUser: hi\n\nAssistant: hello\n\nUser: how are you?\n\nReply to the last user message.',
    );
  });

  it('streams the reply from the CLI with tools and MCP turned off', async () => {
    const reply = await collect(
      provider().complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'hello' }] }),
    );
    expect(reply).toBe(
      '[You are Nimbus, an agent in Fauve, a personal multi-agent assistant app. You run on a private host and chat through the desktop or phone app. Reply in a natural, conversational way.] hello',
    );
    expect(provider().label).toBe('Claude · sonnet · medium');
    expect(provider().labelFor('opus')).toBe('Claude · opus · medium');
  });

  it('reports a thinking block as a status before the reply', async () => {
    const chunks: ModelChunk[] = [];
    for await (const chunk of provider().complete({
      botName: 'Nimbus',
      messages: [{ role: 'user', content: 'THINK' }],
    })) {
      chunks.push(chunk);
    }
    expect(chunks[0]).toEqual({ kind: 'status', text: 'Working through it' });
    expect(chunks.slice(1).join('')).toBe(
      '[You are Nimbus, an agent in Fauve, a personal multi-agent assistant app. You run on a private host and chat through the desktop or phone app. Reply in a natural, conversational way.] THINK',
    );
  });

  it('gives the bot its description as a persona', async () => {
    const reply = await collect(
      provider().complete({
        botName: 'Nimbus',
        botDescription: '  A cheerful weather nerd.  ',
        context: 'Memory: likes rain',
        messages: [{ role: 'user', content: 'SYSTEM' }],
      }),
    );
    expect(reply).toBe(
      `[You are Nimbus, an agent in Fauve, a personal multi-agent assistant app. You run on a private host and chat through the desktop or phone app. Reply in a natural, conversational way.\n\n${deviceOriginInstruction}\n\nAbout you from Agent settings: A cheerful weather nerd.\n\n${statusInstruction}\n\n${toolBatchingInstruction}\n\n${memoryInstruction}\n\n${learnSkillInstruction}\n\n${chatContentInstruction}\n\n${verifyInstruction}\n\n${interfaceInstruction}\n\n${manualInstruction}\n\nMemory: likes rain] SYSTEM`,
    );
    expect(botIntro({ botName: 'Nimbus', botDescription: ' ' })).toBe(
      `You are Nimbus, an agent in Fauve, a personal multi-agent assistant app. You run on a private host and chat through the desktop or phone app. Reply in a natural, conversational way.\n\n${deviceOriginInstruction}\n\n${statusInstruction}\n\n${toolBatchingInstruction}\n\n${memoryInstruction}\n\n${learnSkillInstruction}\n\n${chatContentInstruction}\n\n${verifyInstruction}\n\n${interfaceInstruction}\n\n${manualInstruction}`,
    );
  });

  it('fails when the CLI reports an error', async () => {
    await expect(
      collect(
        provider().complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'FAIL' }] }),
      ),
    ).rejects.toThrow('Claude Code failed (exit 1)');
  });

  it('logs the CLI error output without sending it to the chat', async () => {
    const lines: string[] = [];
    const logged = new ClaudeCodeModelProvider({
      command: 'claude',
      model: 'sonnet',
      effort: undefined,
      cwd: process.cwd(),
      log: (line) => lines.push(line),
      spawnImpl: fakeSpawn,
    });
    await expect(
      collect(
        logged.complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'FAIL' }] }),
      ),
    ).rejects.toThrow('Claude Code failed (exit 1)');
    expect(lines).toEqual(['claude: not signed in']);
    expect(lines.join('').includes('\u0007')).toBe(false);
    expect(lines.join('').includes('\u009b')).toBe(false);
  });

  it('fails as signed out when Claude Code says to run /login, so no second try is made', async () => {
    expect(
      parseClaudeLine(
        JSON.stringify({
          type: 'result',
          is_error: true,
          result: 'Login expired · Run /login to sign in again',
        }),
      ),
    ).toEqual({ kind: 'error', signedOut: true });
    const run = collect(
      provider().complete({
        botName: 'Nimbus',
        messages: [{ role: 'user', content: 'SIGNED_OUT' }],
      }),
    );
    await expect(run).rejects.toThrow('Claude Code is not signed in');
    await expect(run).rejects.toBeInstanceOf(AgentSignedOutError);
  });

  it('stops a CLI that hangs', async () => {
    const slow = new ClaudeCodeModelProvider({
      command: 'claude',
      model: 'sonnet',
      effort: undefined,
      cwd: process.cwd(),
      timeoutMs: 200,
      spawnImpl: fakeSpawn,
    });
    const run = collect(
      slow.complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'HANG' }] }),
    );
    await expect(run).rejects.toThrow('Claude Code timed out after 0.2 s');
    await expect(run).rejects.toBeInstanceOf(LastingProviderError);
  });

  it('keeps gateway secrets out of the CLI env', async () => {
    process.env.FAUVE_GATEWAY_TOKEN = 'secret';
    try {
      await expect(
        collect(
          provider().complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'ENV' }] }),
        ),
      ).resolves.toContain('ENV');
    } finally {
      delete process.env.FAUVE_GATEWAY_TOKEN;
    }
  });

  it('spawns the CLI with PWD set to its cwd', async () => {
    const cwd = tmpdir();
    let env: NodeJS.ProcessEnv | undefined;
    const capture = ((command: string, args: readonly string[], options: SpawnOptions) => {
      env = options.env;
      return fakeSpawn(command, args, options);
    }) as typeof spawn;
    const claude = new ClaudeCodeModelProvider({
      command: 'claude',
      model: 'sonnet',
      effort: undefined,
      cwd,
      spawnImpl: capture,
    });
    await collect(
      claude.complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'hi' }] }),
    );
    expect(env?.['PWD']).toBe(cwd);
  });

  it('force-kills a CLI that ignores SIGTERM', async () => {
    const stubborn = new ClaudeCodeModelProvider({
      command: 'claude',
      model: 'sonnet',
      effort: undefined,
      cwd: process.cwd(),
      timeoutMs: 100,
      killGraceMs: 100,
      spawnImpl: fakeSpawn,
    });
    const started = Date.now();
    await expect(
      collect(
        stubborn.complete({
          botName: 'Nimbus',
          messages: [{ role: 'user', content: 'IGNORE_TERM' }],
        }),
      ),
    ).rejects.toThrow('Claude Code timed out after 0.1 s');
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('stops the CLI when the turn is aborted', async () => {
    const controller = new AbortController();
    const turn = provider().complete({
      botName: 'Nimbus',
      messages: [{ role: 'user', content: 'HANG' }],
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    await expect(collect(turn)).rejects.toThrow('Claude Code stopped');
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('does not start the CLI for a turn that is already aborted', async () => {
    let spawned = false;
    const watched = new ClaudeCodeModelProvider({
      command: 'claude',
      model: 'sonnet',
      effort: undefined,
      cwd: process.cwd(),
      spawnImpl: ((...args: Parameters<typeof spawn>) => {
        spawned = true;
        return fakeSpawn(...args);
      }) as typeof spawn,
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      collect(
        watched.complete({
          botName: 'Nimbus',
          messages: [{ role: 'user', content: 'hi' }],
          signal: controller.signal,
        }),
      ),
    ).rejects.toThrow('Claude Code stopped');
    expect(spawned).toBe(false);
  });

  it('refuses a parent folder others can write, unless it is sticky or on Windows', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'fauve-claude-test-'));
    try {
      const parent = path.join(base, 'parent');
      const dir = path.join(parent, 'cwd');
      preparePrivateDir(dir);
      chmodSync(parent, 0o777);
      expect(() => preparePrivateDir(dir)).toThrow(`its parent ${parent} must be a real directory`);
      chmodSync(parent, 0o1777);
      expect(preparePrivateDir(dir)).toBe(dir);
      chmodSync(parent, 0o777);
      chmodSync(dir, 0o777);
      expect(preparePrivateDir(dir, 'win32')).toBe(dir);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('refuses any ancestor others can write, unless it is sticky, through symlinks too', () => {
    const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'fauve-claude-test-')));
    try {
      const real = path.join(base, 'real');
      mkdirSync(real);
      symlinkSync(real, path.join(base, 'link'));
      const dir = path.join(base, 'link', 'parent', 'cwd');
      expect(preparePrivateDir(dir)).toBe(dir);
      chmodSync(real, 0o777);
      expect(() => preparePrivateDir(dir)).toThrow(`its ancestor ${real} must be a real directory`);
      chmodSync(real, 0o1777);
      expect(preparePrivateDir(dir)).toBe(dir);
      chmodSync(real, 0o755);
      chmodSync(base, 0o777);
      expect(() => preparePrivateDir(dir)).toThrow(`its ancestor ${base} must be a real directory`);
      expect(preparePrivateDir(dir, 'win32')).toBe(dir);
    } finally {
      chmodSync(base, 0o700);
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('creates the Fauve home private, tightens it, and refuses one it cannot trust', () => {
    const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'fauve-claude-test-')));
    try {
      const home = path.join(base, '.fauve');
      expect(prepareFauveHome(home)).toBe(home);
      expect(statSync(home).mode & 0o777).toBe(0o700);
      chmodSync(home, 0o755);
      prepareFauveHome(home);
      expect(statSync(home).mode & 0o777).toBe(0o700);
      chmodSync(home, 0o755);
      expect(prepareFauveHome(home, 'win32')).toBe(home);
      expect(statSync(home).mode & 0o777).toBe(0o755);
      const linked = path.join(base, 'linked');
      symlinkSync(home, linked);
      const acl = 'Fauve checks mode bits, not ACLs';
      expect(() => prepareFauveHome(linked)).toThrow(`Refusing ${linked}: it is a symlink`);
      const file = path.join(base, 'file');
      writeFileSync(file, '');
      expect(() => prepareFauveHome(file)).toThrow(`Refusing ${file}: it is not a directory`);
      expect(() => prepareFauveHome(linked, 'win32')).toThrow(
        `Refusing ${linked}: it is a symlink`,
      );
      expect(() => prepareFauveHome(file, 'win32')).toThrow(
        `Refusing ${file}: it is not a directory`,
      );
      for (const target of [linked, file]) {
        expect(() => prepareFauveHome(target)).not.toThrow(acl);
      }
      chmodSync(home, 0o755);
      expect(() => prepareFauveHome(linked)).toThrow(`Refusing ${linked}`);
      expect(statSync(home).mode & 0o777).toBe(0o755);
      const uid = process.getuid?.() ?? 0;
      const getuid = vi.spyOn(process, 'getuid').mockReturnValue(uid + 1);
      try {
        expect(() => prepareFauveHome(home)).toThrow(
          `Refusing ${home}: it belongs to another user (${acl})`,
        );
      } finally {
        getuid.mockRestore();
      }
      expect(statSync(home).mode & 0o777).toBe(0o755);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('refuses an Fauve home of this user that it cannot open', (context) => {
    context.skip(
      process.getuid === undefined || process.getuid() === 0,
      'mode 0000 does not block root, and Windows has no POSIX modes',
    );
    const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'fauve-claude-test-')));
    const home = path.join(base, '.fauve');
    try {
      prepareFauveHome(home);
      chmodSync(home, 0o000);
      expect(() => prepareFauveHome(home)).toThrow(
        `Refusing ${home}: cannot open it (permission denied) (check permissions or ACLs)`,
      );
      expect(() => prepareFauveHome(home)).not.toThrow('Fauve checks mode bits, not ACLs');
      expect(() => prepareFauveHome(home)).not.toThrow('another user');
    } finally {
      chmodSync(home, 0o700);
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('drops Unicode format characters that could spoof the log', () => {
    expect(printable('ok\u202Egnp.exe\u200B\u200D\u2066x\u2069\uFEFF\u00ADend')).toBe(
      'okgnp.exexend',
    );
  });

  it('drops private-use and unassigned code points', () => {
    expect(printable('built on \uF8FF macOS\u{F0000} \u0378ok')).toBe('built on  macOS ok');
  });

  it('caps a run of combining marks at four, enough for real scripts', () => {
    expect(printable('Z\u0335\u0321\u0322\u0348\u035E\u0336\u0337\u0338\u0339\u0340a!')).toBe(
      'Z\u0335\u0321\u0322\u0348a!',
    );
    expect(
      printable('\u05D1\u05BC\u05B0\u05E8\u05B5\u05D0\u05E9\u05C1\u05B4\u0596\u05D9\u05EA'),
    ).toBe('\u05D1\u05BC\u05B0\u05E8\u05B5\u05D0\u05E9\u05C1\u05B4\u0596\u05D9\u05EA');
    expect(printable('\u0F56\u0F66\u0F92\u0FB2\u0F74\u0F56\u0F66 \u0F67\u0F71\u0F74\u0F83')).toBe(
      '\u0F56\u0F66\u0F92\u0FB2\u0F74\u0F56\u0F66 \u0F67\u0F71\u0F74\u0F83',
    );
    expect(printable('Vie\u0323\u0302t \u0915\u094D\u0937\u093F')).toBe(
      'Vie\u0323\u0302t \u0915\u094D\u0937\u093F',
    );
  });

  it('drops lone surrogates and keeps paired ones', () => {
    expect(printable('a\uD800b\uDFFFc\u{1F600}d\uDBFF')).toBe('abc\u{1F600}d');
  });

  it('accepts a relative folder and checks it where it resolves', () => {
    const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'fauve-claude-test-')));
    try {
      const relative = path.relative(process.cwd(), path.join(base, 'cwd'));
      expect(path.isAbsolute(relative)).toBe(false);
      expect(preparePrivateDir(relative)).toBe(relative);
      expect(statSync(path.join(base, 'cwd')).mode & 0o777).toBe(0o700);
      chmodSync(base, 0o777);
      expect(() => preparePrivateDir(relative)).toThrow('must be a real directory');
    } finally {
      chmodSync(base, 0o700);
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('checks a folder whose parent is the filesystem root without crashing', () => {
    expect(() => preparePrivateDir('/usr')).toThrow(
      'Refusing the agent folder /usr: it must be a private directory',
    );
    expect(preparePrivateDir('/usr', 'win32')).toBe('/usr');
  });

  it('keeps a child log on one line', () => {
    expect(printable('boom\n[gateway] forged\r\n\u2028next\u0085end\n')).toBe(
      'boom [gateway] forged next end',
    );
  });

  it('uses only a private working folder', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'fauve-claude-test-'));
    try {
      const fresh = preparePrivateDir(path.join(base, 'cwd'));
      expect(statSync(fresh).mode & 0o777).toBe(0o700);
      const shared = path.join(base, 'shared');
      preparePrivateDir(shared);
      chmodSync(shared, 0o777);
      expect(() => preparePrivateDir(shared)).toThrow('must be a private directory');
      chmodSync(shared, 0o750);
      expect(() => preparePrivateDir(shared)).toThrow('must be a private directory');
      chmodSync(shared, 0o704);
      expect(() => preparePrivateDir(shared)).toThrow('must be a private directory');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('names the missing CLI', async () => {
    const missing = new ClaudeCodeModelProvider({
      command: 'fauve-no-such-claude-cli',
      model: 'sonnet',
      effort: undefined,
      cwd: process.cwd(),
    });
    expect(missing.label).toBe('Claude · sonnet');
    const run = collect(
      missing.complete({ botName: 'Nimbus', messages: [{ role: 'user', content: 'hi' }] }),
    );
    await expect(run).rejects.toThrow('Claude Code CLI not found');
    await expect(run).rejects.toBeInstanceOf(LastingProviderError);
  });
});
