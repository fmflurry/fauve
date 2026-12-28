import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isBuildWarning } from './strict-build.mjs';

it('detects build diagnostics with or without workspace prefixes and color', () => {
  for (const line of [
    '▲ [WARNING] NG8102',
    'apps/desktop build: ▲ \x1b[33m[WARNING]\x1b[0m budget exceeded',
    'packages/shared build: (node:12) [DEP0123] DeprecationWarning: old API',
    'apps/browser-extension build: (!) Some chunks are too large',
    'apps/desktop prebuild:  WARN  Unsupported engine',
    '[WARN] Ignored option',
    'Warning: invalid configuration',
  ])
    assert.ok(isBuildWarning(line), line);
  for (const line of ['apps/desktop build: warnings.svg  12 kB', '0 warnings', 'Done']) {
    assert.equal(isBuildWarning(line), false, line);
  }
});
