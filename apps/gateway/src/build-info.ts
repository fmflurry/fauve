import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const buildInfoFile = 'build-info.json';

const shaPattern = /^[0-9a-f]{40}$/;

export function parseBuildSha(raw: string): string | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const sha = (data as { sha?: unknown }).sha;
  return typeof sha === 'string' && shaPattern.test(sha) ? sha : null;
}

export function readBuildSha(
  directory: string = dirname(fileURLToPath(import.meta.url)),
): string | null {
  try {
    return parseBuildSha(readFileSync(join(directory, buildInfoFile), 'utf8'));
  } catch {
    return null;
  }
}
