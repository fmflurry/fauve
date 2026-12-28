import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { hasDisplay, launch } from './install-ui.mjs';

const home = os.homedir();
const mac = process.platform === 'darwin';
const windows = process.platform === 'win32';

export function releaseFolder(repo) {
  const desktop = path.join(repo, 'apps', 'desktop', 'src-tauri');
  return path.resolve(desktop, process.env.CARGO_TARGET_DIR || 'target', 'release');
}

// Keep the installed copy separate from Cargo output. A later host build must never
// replace the client, and a client update must not touch the host's setup.json.
export async function installClient(repo, { dryRun, yes }, run) {
  const release = releaseFolder(repo);
  const name = 'Fauve Client';
  let app;
  if (mac) {
    app = path.join(home, 'Applications', name + '.app');
    if (!dryRun) {
      if (
        existsSync(app) &&
        !readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8').includes('app.fauve.client')
      ) {
        throw new Error('Already in use: ' + app);
      }
      cpSync(path.join(release, 'bundle', 'macos', name + '.app'), app, { recursive: true });
    }
  } else {
    const folder = windows
      ? path.join(process.env.LOCALAPPDATA, name)
      : path.join(home, '.local', 'bin');
    app = path.join(folder, windows ? name + '.exe' : 'fauve-client');
    if (!dryRun) {
      mkdirSync(folder, { recursive: true });
      copyFileSync(path.join(release, windows ? 'fauve-desktop.exe' : 'fauve-desktop'), app);
      if (windows) {
        await run('powershell.exe', [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          [
            "$ErrorActionPreference = 'Stop'",
            "$path = Join-Path ([Environment]::GetFolderPath('Programs')) 'Fauve Client.lnk'",
            '$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)',
            "$shortcut.TargetPath = Join-Path $env:LOCALAPPDATA 'Fauve Client\\Fauve Client.exe'",
            '$shortcut.Save()',
          ].join('; '),
        ]);
      } else {
        const data = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
        const entries = path.join(data, 'applications');
        mkdirSync(entries, { recursive: true });
        const icon = path.join(data, 'app.fauve.client.png');
        copyFileSync(path.join(repo, 'apps/desktop/src-tauri/icons/128x128.png'), icon);
        const exec = app
          .replaceAll('%', '%%')
          .replace(/["`$\\]/g, '\\$&')
          .replaceAll('\\', '\\\\');
        writeFileSync(
          path.join(entries, 'app.fauve.client.desktop'),
          [
            '[Desktop Entry]',
            'Type=Application',
            'Name=' + name,
            'Exec="' + exec + '"',
            'Icon=' + icon,
            'Terminal=false',
            'Categories=Network;',
            '',
          ].join('\n'),
        );
      }
    }
  }
  if (!dryRun && !yes && hasDisplay()) {
    if (mac) await launch('open', [app]);
    else await launch(app, []);
  }
  return app;
}
