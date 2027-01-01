import process from 'node:process';
import { createHash } from 'node:crypto';
import { draw } from './visual-holdout.mjs';
import { markerAppeared } from '../computer-image-check.mjs';

const results = draw().map(({ id, region, rgb, before, after, expected }) => ({
  id,
  region,
  rgb,
  expected,
  actual: markerAppeared(before, after, region, rgb),
  sha: createHash('sha256').update(before.data).update(after.data).digest('hex'),
}));
process.stdout.write(JSON.stringify(results, null, 2) + '\n');
if (results.some((r) => r.expected !== r.actual)) process.exitCode = 1;
