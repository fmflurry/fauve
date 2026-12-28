import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import process from 'node:process';

if (process.platform === 'darwin') {
  mkdirSync('dist', { recursive: true });
  const cpu = process.env.FAUVE_MAC_CPU ?? process.arch;
  if (cpu !== 'arm64' && cpu !== 'x64') throw new Error('Unsupported macOS CPU');
  const arch = cpu === 'arm64' ? 'arm64' : 'x86_64';
  execFileSync(
    '/usr/bin/swiftc',
    [
      '-parse-as-library',
      '-O',
      '-target',
      arch + '-apple-macosx13.0',
      'native/LiveDesktop.swift',
      '-o',
      'dist/live-desktop',
    ],
    { stdio: 'inherit' },
  );
  execFileSync(
    '/usr/bin/swiftc',
    [
      '-parse-as-library',
      '-O',
      '-target',
      arch + '-apple-macosx13.0',
      'native/PluginCalendar.swift',
      '-o',
      'dist/plugin-calendar',
      '-Xlinker',
      '-sectcreate',
      '-Xlinker',
      '__TEXT',
      '-Xlinker',
      '__info_plist',
      '-Xlinker',
      'native/PluginCalendar.plist',
    ],
    { stdio: 'inherit' },
  );
}
