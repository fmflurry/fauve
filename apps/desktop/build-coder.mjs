// The standalone installer only installs the desktop and shared packages. Bundle
// the worker directly from source, without building or starting a gateway.
import { assertSafeBundle } from '../../scripts/bundle-safety.mjs';
import { build } from 'esbuild';
import path from 'node:path';
import process from 'node:process';

const desktop = import.meta.dirname;
await build({
  absWorkingDir: desktop,
  entryPoints: ['../gateway/src/coder-client.ts'],
  nodePaths: [path.join(desktop, 'node_modules')],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  minify: true,
  outfile: process.argv[2],
});
assertSafeBundle(process.argv[2]);
