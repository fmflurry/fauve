import { expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { publishTemplate, publishedTemplates } from './template-catalog.js';

it('discovers only catalog choices across hosts sharing a directory', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fauve-templates-'));
  try {
    const code = 'fauve-v1/coder/tall/flower';
    await publishTemplate(folder, code);
    await publishTemplate(folder, code);
    await writeFile(path.join(folder, 'private.fauve'), 'private');
    await expect(publishTemplate(folder, 'fauve-v1/../../private')).rejects.toThrow();
    await expect(publishTemplate(folder, 'fauve-v1/assistant/{{secrets.TOKEN}}')).rejects.toThrow();
    expect(await publishedTemplates(folder)).toEqual([code]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
