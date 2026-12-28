import { homedir } from 'node:os';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveOnPath } from './path-lookup.js';
import { AcpModelProvider } from './acp-provider.js';
import { modelCatalog } from './model-catalog.js';

const folder = () => path.join(homedir(), '.fauve', 'coder-agents');
export function profile(id: string) {
  if (!/^(local|cloud)-[a-z0-9-]{1,26}$/.test(id)) return;
  try {
    const file = path.join(folder(), id + '.json');
    if (statSync(file).size > 65536) return;
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (
      !data ||
      typeof data !== 'object' ||
      !('command' in data) ||
      typeof data.command !== 'string' ||
      !path.isAbsolute(data.command) ||
      !('args' in data) ||
      !Array.isArray(data.args) ||
      data.args.length > 32 ||
      !data.args.every((arg) => typeof arg === 'string')
    )
      return;
    const command = resolveOnPath(data.command, '');
    if (command) return { command, args: data.args as string[] };
  } catch {
    return;
  }
}
export function localProfiles(root: string, cloud: boolean) {
  let files: string[];
  try {
    files = readdirSync(folder());
  } catch {
    return [];
  }
  return files
    .sort()
    .filter((file) => file.endsWith('.json') && (cloud || !file.startsWith('cloud-')))
    .flatMap((file) => {
      const id = file.slice(0, -5);
      const registered = profile(id);
      return registered
        ? [
            {
              id,
              label: id.slice(6),
              catalog: modelCatalog({
                root,
                command: () => registered.command,
                args: registered.args,
                envAllowlist: true,
              }),
            },
          ]
        : [];
    })
    .slice(0, 20);
}
export function profileWorker(root: string, id: string) {
  const registered = profile(id);
  if (registered)
    return new AcpModelProvider({
      ...registered,
      root,
      envAllowlist: true,
      onceOnly: true,
      label: id,
    });
  return undefined;
}
