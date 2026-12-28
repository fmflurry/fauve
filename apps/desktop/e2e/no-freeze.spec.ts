import { writeFileSync } from 'node:fs';
import { expect, test, type CDPSession, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

declare global {
  interface Window {
    fauveStream?: {
      push(events: readonly object[]): void;
      close(): void;
      addRow(botId: string, row: object): void;
      readonly request: { readonly botId: string; readonly content: string } | null;
    };
    fauvePerf?: {
      longTasks: number[];
      keys: number[];
      keyWaits: number[];
      frameBlocking: number[];
    };
  }
}

const historySize = 400;

function history(): object[] {
  const start = Date.parse('2026-11-01T08:00:00.000Z');
  return Array.from({ length: historySize }, (_, index) => {
    const user = index % 2 === 0;
    return {
      id: `history-${index}`,
      role: user ? 'user' : 'assistant',
      content: user
        ? `Question ${index}: how does part ${index} work?`
        : [
            `## Part ${index}`,
            '',
            `Here is how **part ${index}** works, step by step:`,
            '',
            '1. It reads the input.',
            '2. It checks the rules.',
            '3. It writes the result.',
            '',
            '| Step | Time |',
            '| ---- | ---- |',
            '| read | 2 ms |',
            '| write | 3 ms |',
            '',
            '```ts',
            ...Array.from({ length: 12 }, (_, line) => `const value${line} = compute(${line});`),
            '```',
          ].join('\n'),
      createdAt: new Date(start + index * 60_000).toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
    };
  });
}

async function holdChatStream(page: Page): Promise<void> {
  await page.addInitScript((rows) => {
    const realFetch = window.fetch.bind(window);
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    let request: { botId: string; content: string } | null = null;
    const encoder = new TextEncoder();
    const storedRows = new Map<string, object[]>();
    const store = (row: { botId?: unknown } | undefined): void => {
      if (row !== undefined && typeof row.botId === 'string') {
        storedRows.set(row.botId, [...(storedRows.get(row.botId) ?? []), row]);
      }
    };
    window.fauveStream = {
      push: (events) => {
        for (const event of events) {
          const said = event as { userMessage?: object; assistantMessage?: object };
          store(said.userMessage);
          store(said.assistantMessage);
        }
        controller?.enqueue(
          encoder.encode(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')),
        );
      },
      close: () => controller?.close(),
      addRow: (botId, row) => store({ ...row, botId }),
      get request() {
        return request;
      },
    };
    const perf = {
      longTasks: [] as number[],
      keys: [] as number[],
      keyWaits: [] as number[],
      frameBlocking: [] as number[],
    };
    window.fauvePerf = perf;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        perf.longTasks.push(entry.duration);
      }
    }).observe({ type: 'longtask', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'keydown' || entry.name === 'keypress' || entry.name === 'input') {
          perf.keys.push(entry.duration);
          const timing = entry as PerformanceEventTiming;
          perf.keyWaits.push(timing.processingEnd - timing.startTime);
        }
      }
    }).observe({ type: 'event', durationThreshold: 16, buffered: true } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        perf.frameBlocking.push(
          (entry as unknown as { blockingDuration: number }).blockingDuration,
        );
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const match = /\/v1\/bots\/([^/]+)\/messages$/.exec(new URL(url).pathname);
      if (match?.[1] === undefined) {
        return realFetch(input, init);
      }
      const botId = decodeURIComponent(match[1]);
      if ((init?.method ?? 'GET') !== 'POST') {
        const messages = [
          ...rows.map((row) => ({ ...row, botId })),
          ...(storedRows.get(botId) ?? []),
        ];
        return new Response(JSON.stringify({ messages }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
      request = { botId, content: body.content ?? '' };
      const stream = new ReadableStream<Uint8Array>({
        start: (opened) => {
          controller = opened;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    };
  }, history());
}

const requestId = 'e2e-no-freeze';

async function heapAfterGc(cdp: CDPSession): Promise<number> {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  const usage = await cdp.send('Runtime.getHeapUsage');
  return usage.usedSize;
}

async function openLongChat(page: Page): Promise<void> {
  await holdChatStream(page);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();
  await expect(page.locator('ol.transcript')).toContainText(`Part ${historySize - 1}`);
}

test('the composer keeps up with typing while a long reply streams into a long chat', async ({
  page,
}) => {
  await openLongChat(page);
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.fill('Tell me everything');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => page.evaluate(() => window.fauveStream?.request ?? null)).not.toBeNull();
  await page.evaluate((id) => {
    const asked = window.fauveStream?.request;
    window.fauveStream?.push([
      {
        type: 'chat.ack',
        requestId: id,
        userMessage: {
          id: crypto.randomUUID(),
          botId: asked?.botId,
          role: 'user',
          content: asked?.content,
          createdAt: new Date().toISOString(),
          sourceDeviceId: null,
          screenshotId: null,
        },
      },
    ]);
  }, requestId);
  const cdp = await page.context().newCDPSession(page);
  const heap = (): Promise<number> => heapAfterGc(cdp);
  const heapBefore = await heap();
  await page.evaluate(() => {
    if (window.fauvePerf !== undefined) {
      window.fauvePerf.longTasks.length = 0;
      window.fauvePerf.keys.length = 0;
      window.fauvePerf.keyWaits.length = 0;
      window.fauvePerf.frameBlocking.length = 0;
    }
  });

  const streaming = page.evaluate(async (id) => {
    for (let burst = 0; burst < 30; burst++) {
      const events = Array.from({ length: 25 }, (_, token) => ({
        type: 'chat.delta',
        requestId: id,
        delta:
          token === 24
            ? `\n\n- item ${burst} with \`code\` and **bold**\n\n`
            : `word${burst}-${token} `,
      }));
      window.fauveStream?.push(events);
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }, requestId);
  const typed = 'and then tell me more about part three, please';
  await composer.click();
  await page.keyboard.type(typed, { delay: 20 });
  await streaming;

  await expect(composer).toHaveText(typed);
  await expect(page.locator('ol.transcript')).toContainText('item 29 with');
  const perf = await page.evaluate(
    () => window.fauvePerf ?? { longTasks: [], keys: [], keyWaits: [], frameBlocking: [] },
  );
  const longest = Math.max(0, ...perf.longTasks);
  const blocked = perf.longTasks.reduce((sum, duration) => sum + Math.max(0, duration - 50), 0);
  const slowestKey = Math.max(0, ...perf.keys);
  const heapGrowth = (await heap()) - heapBefore;
  const metrics = JSON.stringify({
    longTasks: perf.longTasks.length,
    longestTaskMs: Math.round(longest),
    totalBlockingMs: Math.round(blocked),
    slowKeys: perf.keys.length,
    slowestKeyMs: Math.round(slowestKey),
    heapGrowthMb: Math.round(heapGrowth / 1e5) / 10,
  });
  test.info().annotations.push({ type: 'no-freeze metrics', description: metrics });
  process.stdout.write(`NO-FREEZE METRICS ${metrics}\n`);
  expect(blocked).toBeLessThan(300);
  expect(longest).toBeLessThan(150);
  expect(slowestKey).toBeLessThan(200);
});

const golemCount = 4;
const turnCount = 4;

test('a turn end and a live read on a store of several long chats never block typing', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const suffix = Math.random().toString(36).slice(2, 7);
  const golems: { id: string; name: string }[] = [];
  for (let index = 0; index < golemCount; index++) {
    const name = `Freeze ${index} ${suffix}`;
    const created = await page.request.post(`${gatewayUrl}/v1/bots`, { data: { name } });
    expect(created.ok()).toBe(true);
    const bot = (await created.json()) as { id: string };
    golems.push({ id: bot.id, name });
  }
  await openLongChat(page);
  const sidebar = page.locator('aside');
  for (const golem of golems) {
    await sidebar.getByRole('button', { name: golem.name, exact: true }).click();
    await expect(page.locator('ol.transcript')).toContainText(`Part ${historySize - 1}`);
  }
  await sidebar.getByRole('button', { name: 'Medic', exact: true }).click();
  await expect(page.locator('ol.transcript')).toContainText(`Part ${historySize - 1}`);

  const cdp = await page.context().newCDPSession(page);
  const composer = page.getByRole('textbox', { name: 'Message' });
  const heaps: number[] = [];
  const profilePath = process.env['FAUVE_E2E_CPU_PROFILE'];

  for (let turn = 0; turn < turnCount; turn++) {
    if (turn === 1) {
      await page.evaluate(() => {
        if (window.fauvePerf !== undefined) {
          window.fauvePerf.longTasks.length = 0;
          window.fauvePerf.keys.length = 0;
          window.fauvePerf.keyWaits.length = 0;
          window.fauvePerf.frameBlocking.length = 0;
        }
      });
      if (profilePath !== undefined) {
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
        await cdp.send('Profiler.start');
      }
    }
    const content = `Turn ${turn}, tell me more`;
    await composer.fill(content);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect
      .poll(() => page.evaluate(() => window.fauveStream?.request?.content ?? null))
      .toBe(content);
    const botId = await page.evaluate(
      ({ id, turn: index }) => {
        const asked = window.fauveStream?.request;
        const now = Date.now();
        const row = (role: string, text: string, offset: number): object => ({
          id: crypto.randomUUID(),
          botId: asked?.botId,
          role,
          content: text,
          createdAt: new Date(now + offset).toISOString(),
          sourceDeviceId: null,
          screenshotId: null,
        });
        window.fauveStream?.push([
          { type: 'chat.ack', requestId: id, userMessage: row('user', asked?.content ?? '', 0) },
        ]);
        for (let burst = 0; burst < 5; burst++) {
          window.fauveStream?.push([
            { type: 'chat.delta', requestId: id, delta: `word${burst} and **more** ` },
          ]);
        }
        window.fauveStream?.push([
          {
            type: 'chat.done',
            requestId: id,
            assistantMessage: row('assistant', `Reply ${index} done.`, 1),
          },
        ]);
        window.fauveStream?.close();
        return asked?.botId ?? '';
      },
      { id: `${requestId}-${turn}`, turn },
    );
    const typed = `next ${turn} `;
    await composer.click();
    await page.keyboard.type(typed, { delay: 20 });
    await expect(page.locator('ol.transcript')).toContainText(`Reply ${turn} done.`);

    const changed = [botId, golems[turn % golemCount]?.id ?? botId];
    await page.evaluate(
      ({ ids, turn: index }) => {
        for (const id of ids) {
          window.fauveStream?.addRow(id, {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: `A routine wrote this, run ${index}.`,
            createdAt: new Date(Date.now() + 5).toISOString(),
            sourceDeviceId: null,
            screenshotId: null,
          });
        }
      },
      { ids: changed, turn },
    );
    for (const id of changed) {
      const patched = await page.request.patch(`${gatewayUrl}/v1/bots/${id}`, {
        data: { description: `Changed ${turn}` },
      });
      expect(patched.ok()).toBe(true);
    }
    await page.keyboard.type('and more', { delay: 20 });
    await expect(page.locator('ol.transcript')).toContainText(`A routine wrote this, run ${turn}.`);
    await composer.fill('');
    heaps.push(await heapAfterGc(cdp));
  }

  if (profilePath !== undefined) {
    const { profile } = await cdp.send('Profiler.stop');
    writeFileSync(profilePath, JSON.stringify(profile));
  }
  const perf = await page.evaluate(
    () => window.fauvePerf ?? { longTasks: [], keys: [], keyWaits: [], frameBlocking: [] },
  );
  const longest = Math.max(0, ...perf.longTasks);
  const blocked = perf.longTasks.reduce((sum, duration) => sum + Math.max(0, duration - 50), 0);
  const slowestKey = Math.max(0, ...perf.keys);
  const keyWait = Math.max(0, ...perf.keyWaits);
  const frameBlocked = Math.max(0, ...perf.frameBlocking);
  const first = heaps[1] ?? 0;
  const last = heaps[heaps.length - 1] ?? 0;
  const perTurn = (last - first) / Math.max(1, heaps.length - 2);
  const metrics = JSON.stringify({
    golems: golemCount + 1,
    rowsPerGolem: historySize,
    turns: turnCount - 1,
    longTasks: perf.longTasks.length,
    longestTaskMs: Math.round(longest),
    totalBlockingMs: Math.round(blocked),
    slowKeys: perf.keys.length,
    slowestKeyMs: Math.round(slowestKey),
    keyWaitMs: Math.round(keyWait),
    frameBlockingMs: Math.round(frameBlocked),
    heapMb: heaps.map((size) => Math.round(size / 1e5) / 10),
    heapPerTurnMb: Math.round(perTurn / 1e5) / 10,
  });
  test.info().annotations.push({ type: 'store-write metrics', description: metrics });
  process.stdout.write(`STORE-WRITE METRICS ${metrics}\n`);
  expect(perf.longTasks).toHaveLength(0);
  expect(frameBlocked).toBeLessThan(50);
  expect(keyWait).toBeLessThan(50);
  expect(perTurn).toBeLessThan(5e5);
});
