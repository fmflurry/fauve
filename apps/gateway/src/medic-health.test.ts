import { mkdtemp, mkdir, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { inspectStorage, medicHealth } from './medic-health.js';
import { doctorGolemId, seedTeam } from './doctor-golem.js';
import { openBotStore } from './store.js';
import { createGatewayServer } from './server.js';
import { consumeSseBuffer } from '@fauve/shared';
import { EchoModelProvider } from './echo-provider.js';

const now = new Date('2026-12-16T12:00:00Z');
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'medic-'));
  const store = openBotStore(':memory:');
  cleanups.push(async () => {
    store.close();
    await rm(root, { force: true, recursive: true });
  });
  seedTeam(store, () => now);
  const files = path.join(root, 'attachments');
  await mkdir(files);
  const old = path.join(files, 'private-token');
  await writeFile(old, 'sensitive content');
  await truncate(old, 110 * 1024 ** 2);
  await utimes(old, new Date('2025-01-01'), new Date('2025-01-01'));
  return { root, store, files, old };
}

it('checks only installation metadata, excludes links, and discloses a partial scan', async () => {
  const { root, files, old } = await setup();
  await symlink(old, path.join(files, 'link'));
  await symlink(files, path.join(root, 'shared'));
  const result = await inspectStorage(root, now);
  expect(result.text).toContain('attachments: 110.0 MiB');
  expect(result.text).not.toMatch(/sensitive content|private-token|shared/);
  expect(result.warnings.join(' ')).toContain('Review attachments');
  expect((await inspectStorage(root, now, 1)).text).toContain('Partial scan');
  await utimes(old, now, now);
  expect((await inspectStorage(root, now)).warnings.join(' ')).not.toContain('Review attachments');
});

it('reminds the owner in Medic once a week, respects the scheduler and answers /health locally', async () => {
  const { root, store } = await setup();
  const off = medicHealth(root, store, () => false);
  await off.check(now);
  expect(store.listMessages(doctorGolemId)).toHaveLength(0);
  const medic = medicHealth(root, store, () => true);
  await medic.check(now);
  await medicHealth(root, store, () => true).check(now);
  expect(store.listMessages(doctorGolemId)).toHaveLength(1);
  const botId = store.listBots()[0]!.id;
  const routineId = randomUUID();
  const at = now.toISOString();
  store.insertRoutine({
    id: routineId,
    botId,
    name: 'watch',
    kind: 'cron',
    schedule: '0 9 * * *',
    prompt: 'watch',
    quiet: true,
    createdAt: at,
    nextRunAt: at,
  });
  const run = randomUUID();
  store.startRoutineRun({ id: run, routineId, botId, startedAt: at });
  store.finishRoutineRun(run, 'failed', 'sensitive output', at);
  const server = createGatewayServer({
    store,
    clock: () => now,
    ids: randomUUID,
    provider: new EchoModelProvider(),
    medicReport: medic.report,
    corsOrigin: '*',
    rateLimitMax: 100,
    rateLimitWindowMs: 10000,
    bodyLimitBytes: 65536,
    schedulerOn: false,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.unshift(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing port');
  vi.spyOn(store.autonomy, 'budgetError').mockReturnValue('Agent daily token limit reached.');
  const response = await fetch(
    `http://127.0.0.1:${address.port}/v1/bots/${doctorGolemId}/messages`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '/health', requestId: randomUUID() }),
    },
  );
  const { events } = consumeSseBuffer(await response.text());
  const result = events.at(-1);
  expect(result?.type === 'chat.done' && result.assistantMessage.content).toContain(
    'Routines whose latest run failed: 1',
  );
  expect(JSON.stringify(result)).not.toMatch(/sensitive output|private-token/);
});
