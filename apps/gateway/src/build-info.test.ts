import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildInfoFile, parseBuildSha, readBuildSha } from './build-info.js';

const sha = '0123456789abcdef0123456789abcdef01234567';
const dirs: string[] = [];

function dirWith(content: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'fauve-build-info-'));
  dirs.push(dir);
  if (content !== null) {
    writeFileSync(join(dir, buildInfoFile), content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('build info', () => {
  it('reads the sha written beside the built gateway', () => {
    const dir = dirWith(JSON.stringify({ sha, builtAt: '2026-12-05T10:00:00.000Z' }));
    expect(readBuildSha(dir)).toBe(sha);
  });

  it('is null without a build-info file, as under tsx', () => {
    expect(readBuildSha(dirWith(null))).toBeNull();
  });

  it('is null for anything but a full lowercase sha', () => {
    expect(parseBuildSha('{')).toBeNull();
    expect(parseBuildSha('null')).toBeNull();
    expect(parseBuildSha('[]')).toBeNull();
    expect(parseBuildSha('{"sha":null}')).toBeNull();
    expect(parseBuildSha('{"sha":"abc1234"}')).toBeNull();
    expect(parseBuildSha(JSON.stringify({ sha: sha.toUpperCase() }))).toBeNull();
    expect(parseBuildSha(JSON.stringify({ sha: `${sha}\n` }))).toBeNull();
  });
});
