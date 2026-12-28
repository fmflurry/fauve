import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { importTemplate } from '@fauve/shared';

export async function publishedTemplates(folder: string): Promise<string[]> {
  await mkdir(folder, { recursive: true });
  const files = await readdir(folder, { withFileTypes: true });
  return files
    .filter((file) => file.isFile() && file.name.endsWith('.fauve'))
    .map((file) => file.name.slice(0, -'.fauve'.length).replaceAll('_', '/'))
    .filter((code) => validCode(code))
    .sort()
    .slice(0, 250);
}
export function validCode(code: unknown): code is string {
  return (
    typeof code === 'string' &&
    code.length < 100 &&
    /^[a-z0-9/-]+$/.test(code) &&
    importTemplate(code) !== null
  );
}
export async function publishTemplate(folder: string, code: string): Promise<void> {
  if (!validCode(code)) throw new Error('Unknown template');
  await mkdir(folder, { recursive: true });
  const name = code.replaceAll('/', '_') + '.fauve';
  try {
    await writeFile(path.join(folder, name), code, { flag: 'wx', mode: 0o644 });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
}
