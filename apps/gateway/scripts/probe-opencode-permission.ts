import { resolveOnPath } from '../src/path-lookup.js';
import { probeOpencodePermission } from '../src/opencode-probe.js';

const command = resolveOnPath('opencode', process.env['PATH'] ?? '');
if (command === null) {
  process.stdout.write('FAIL: opencode is not on PATH (npm install -g @opencode/cli)\n');
  process.exit(1);
}
const result = await probeOpencodePermission({ command });
process.stdout.write(`${result.ok ? 'PASS' : 'FAIL'}: ${result.detail}\n`);
process.exit(result.ok ? 0 : 1);
