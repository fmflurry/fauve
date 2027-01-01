import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import process from 'node:process';

if (process.platform === 'darwin') {
  mkdirSync('dist', { recursive: true });
  const cpu = process.env.FAUVE_MAC_CPU ?? process.arch;
  if (cpu !== 'arm64' && cpu !== 'x64') throw new Error('Unsupported macOS CPU');
  const arch = cpu === 'arm64' ? 'arm64' : 'x86_64';
  const target = arch + '-apple-macosx13.0';
  execFileSync(
    '/usr/bin/clang',
    [
      '-target',
      target,
      '-O2',
      '-fobjc-arc',
      '-c',
      'native/StillCapture.m',
      '-o',
      'dist/StillCapture.o',
    ],
    { stdio: 'inherit' },
  );
  try {
    execFileSync(
      '/usr/bin/swiftc',
      [
        '-parse-as-library',
        '-O',
        '-target',
        target,
        '-import-objc-header',
        'native/StillCapture.h',
        'dist/StillCapture.o',
        'native/LiveDesktop.swift',
        '-framework',
        'AppKit',
        '-o',
        'dist/live-desktop',
      ],
      { stdio: 'inherit' },
    );
  } finally {
    rmSync('dist/StillCapture.o', { force: true });
  }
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
