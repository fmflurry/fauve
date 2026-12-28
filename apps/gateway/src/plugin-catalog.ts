import { constants } from 'node:fs';
import { mkdir, open, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readPluginManifest, type UserPluginManifest } from '@fauve/shared';

const filename = (m: UserPluginManifest) => m.id + '@' + m.version + '.plugin.json';
export async function publishPlugin(folder: string, manifest: UserPluginManifest) {
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, filename(manifest)), JSON.stringify(manifest, null, 2), {
    flag: 'wx',
    mode: 0o644,
  });
}
export async function pluginCatalog(folder: string, create = true) {
  if (create) await mkdir(folder, { recursive: true });
  const files = await readdir(folder, { withFileTypes: true });
  const manifests: UserPluginManifest[] = [];
  for (const file of files
    .filter((f) => f.isFile() && f.name.endsWith('.plugin.json'))
    .slice(0, 250)) {
    try {
      const handle = await open(
        path.join(folder, file.name),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 32768) continue;
        const buffer = Buffer.alloc(32769);
        const { bytesRead } = await handle.read(buffer);
        if (bytesRead !== stat.size) continue;
        const entry = readPluginManifest(buffer.toString('utf8', 0, bytesRead));
        if (entry.success && file.name === filename(entry.data)) manifests.push(entry.data);
      } finally {
        await handle.close();
      }
    } catch {
      /* Ignore incomplete or unreadable publications. */
    }
  }
  return manifests.sort((a, b) => a.name.localeCompare(b.name));
}
