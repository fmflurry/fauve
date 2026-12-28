import { homedir } from 'node:os';
import path from 'node:path';
import { envHome, resolveOnPath } from './path-lookup.js';

export const claudeRuntimePackage = '@anthropic-ai/claude-code';

export function claudePrefix(env: NodeJS.ProcessEnv): string {
  const candidate = envHome(env);
  const home =
    candidate !== '' && (path.isAbsolute(candidate) || /^[A-Za-z]:[\\/]/.test(candidate))
      ? candidate
      : homedir();
  return path.join(home, '.fauve', 'claude-code');
}

export function managedClaude(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const bin = path.join(claudePrefix(env), 'node_modules', '.bin');
  return resolveOnPath(platform === 'win32' ? 'claude.cmd' : 'claude', bin, { platform });
}

export function claudeRuntimeEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const executable = env.CLAUDE_CODE_EXECUTABLE?.trim() || managedClaude(env);
  return executable ? { CLAUDE_CODE_EXECUTABLE: executable } : {};
}
