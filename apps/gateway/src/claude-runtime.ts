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
  const modules = path.join(claudePrefix(env), 'node_modules');
  if (platform !== 'win32') {
    return resolveOnPath('claude', path.join(modules, '.bin'), { platform });
  }
  // claude.cmd runs bin/claude.exe, a text placeholder until npm runs the package's postinstall.
  // The adapter refuses that. The real binary is in the one platform package npm installed.
  const native = ['x64', 'arm64'].map((arch) =>
    path.join(modules, '@anthropic-ai', `claude-code-win32-${arch}`),
  );
  return resolveOnPath('claude.exe', native.join(';'), { platform });
}

export function claudeRuntimeEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const executable = env.CLAUDE_CODE_EXECUTABLE?.trim() || managedClaude(env);
  return executable ? { CLAUDE_CODE_EXECUTABLE: executable } : {};
}
