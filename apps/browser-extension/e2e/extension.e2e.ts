import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { createTabHub, type TabHub } from '../../gateway/src/browser-tabs.js';
import { EchoModelProvider } from '../../gateway/src/echo-provider.js';
import { createGatewayServer } from '../../gateway/src/server.js';
import { openBotStore, type BotStore } from '../../gateway/src/store.js';
import { callTabTool } from '../../gateway/src/tab-mcp.js';
import { ensureTabPilot, tabPilotId } from '../../gateway/src/tab-pilot.js';

const extensionDir = fileURLToPath(new URL('../dist', import.meta.url));
const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

type ToolAnswer = {
  readonly isError: boolean;
  readonly content: readonly { type: string; text?: string; data?: string }[];
};

type World = {
  readonly context: BrowserContext;
  readonly worker: Worker;
  readonly panel: Page;
  readonly web: Page;
  readonly siteUrl: string;
  readonly baseUrl: string;
  readonly store: BotStore;
  readonly hub: TabHub;
  readonly botId: string;
  readonly dir: string;
  close(): Promise<void>;
};

function testSite(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url === '/next') {
      res.end('<title>Next page</title><h1>Second page</h1>');
      return;
    }
    res.end(`<title>Test shop</title><h1>Golem test page</h1>
      <input aria-label="Name" id="name">
      <input type="password" aria-label="Password" value="hunter2">
      <button onclick="document.getElementById('out').textContent='Hello '+document.getElementById('name').value">Greet</button>
      <p id="out">Nobody greeted yet</p><a href="/next">Next</a>`);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${address.port}/` });
    }),
  );
}

async function postJson(url: string, body: unknown, token?: string): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return text.startsWith('{') ? JSON.parse(text) : text;
}

async function pair(baseUrl: string, name: string, platform: string) {
  const { code } = (await postJson(`${baseUrl}/v1/pairing`, { name, platform })) as {
    code: string;
  };
  return (await postJson(`${baseUrl}/v1/pairing/redeem`, { code })) as {
    token: string;
    device: unknown;
  };
}

async function start(): Promise<World> {
  const site = await testSite();
  const profile = await mkdtemp(path.join(tmpdir(), 'fauve-e2e-profile-'));
  const executablePath = process.env.FAUVE_E2E_CHROMIUM;
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    ...(executablePath === undefined ? { channel: 'chromium' } : { executablePath }),
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      ...(executablePath === undefined ? [] : ['--headless=new']),
    ],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const extensionId = new URL(worker.url()).host;

  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-e2e-gateway-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const hub = createTabHub();
  const gateway = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: `chrome-extension://${extensionId}`,
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 1_000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    tabs: hub,
    attachmentsRoot: path.join(dir, 'attachments'),
    workspaceRoot: path.join(dir, 'workspace'),
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(gateway.address() as { port: number }).port}`;

  const paired = await pair(baseUrl, 'Chrome', 'linux');
  ensureTabPilot(store, () => new Date());
  const botId = tabPilotId;
  await worker.evaluate((items) => chrome.storage.local.set(items), {
    gateway: { baseUrl, token: paired.token, device: paired.device },
  });

  const web = await context.newPage();
  await web.goto(site.url);
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 380, height: 700 });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await panel.waitForSelector('textarea');

  return {
    context,
    worker,
    panel,
    web,
    siteUrl: site.url,
    baseUrl,
    store,
    hub,
    botId,
    dir,
    async close() {
      await context.close();
      gateway.closeAllConnections();
      await new Promise<void>((resolve) => gateway.close(() => resolve()));
      site.server.close();
      store.close();
      await rm(dir, { recursive: true, force: true });
      await rm(profile, { recursive: true, force: true });
    },
  };
}

async function until(check: () => boolean, what: string, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const textOf = (answer: ToolAnswer): string => answer.content[0]?.text ?? '';

async function setAllowAll(world: World, on: boolean): Promise<void> {
  const menu = world.panel.locator('details.menu');
  await menu.locator('summary').click();
  const box = menu.getByRole('checkbox', { name: 'Allow all tab actions' });
  await box.setChecked(on);
  await menu.locator('summary').click();
  const stored = await world.worker.evaluate(() => chrome.storage.local.get('tabAllowAll'));
  assert.equal(stored['tabAllowAll'], on);
}

async function allowAllRunsWithNoCard(world: World): Promise<void> {
  await until(
    () => world.hub.list()[0]?.tabs.some((tab) => tab.url === world.siteUrl) === true,
    'the panel to list the test tab',
  );
  const tab = world.hub.list()[0]?.tabs.find((entry) => entry.url === world.siteUrl);
  assert.ok(tab !== undefined);
  const stored = await world.worker.evaluate(() =>
    chrome.storage.local.get(['tabAllowAll', 'tabSettingsVersion']),
  );
  assert.deepEqual(stored, { tabAllowAll: true, tabSettingsVersion: 1 });

  const step = async (name: string, args: Record<string, unknown>): Promise<ToolAnswer> => {
    const answer = (await callTabTool(
      world.hub,
      world.botId,
      { name, arguments: { tab: tab.id, ...args } },
      { botName: 'Scout' },
    )) as ToolAnswer;
    assert.equal(await world.panel.locator('.tab-ask').count(), 0, `${name} showed no card`);
    say(`  ${name} (no card): ${textOf(answer).split('\n')[0]}`);
    return answer;
  };

  const snapshot = textOf(await step('tab_snapshot', {}));
  const password = /\[(e\d+)\] input password "Password"/.exec(snapshot)?.[1];
  const greet = /\[(e\d+)\] button "Greet"/.exec(snapshot)?.[1];
  assert.ok(password !== undefined && greet !== undefined);
  assert.match(textOf(await step('tab_type', { target: { ref: 'e1' }, text: 'Allow' })), /Typed 5/);
  assert.match(
    textOf(await step('tab_type', { target: { ref: password }, text: 's3cret-pass' })),
    /Typed 11/,
  );
  assert.match(textOf(await step('tab_click', { target: { ref: greet } })), /Clicked/);
  assert.equal(await world.web.textContent('#out'), 'Hello Allow');
  const shot = await step('tab_screenshot', {});
  assert.equal(shot.content[1]?.type, 'image');

  const elsewhere = world.siteUrl.replace('127.0.0.1', 'localhost');
  await world.web.goto(elsewhere);
  const moved = await step('tab_click', { target: { ref: greet } });
  assert.equal(moved.isError, true);
  assert.match(textOf(moved), /^denied: The tab moved to another site/);
  assert.doesNotMatch(textOf(moved), /the owner did not allow/);
  await world.web.goto(world.siteUrl);

  const log = world.panel.locator('.tab-activity');
  await log.locator('summary').click();
  const shown = (await log.textContent()) ?? '';
  assert.match(shown, /Browser activity/);
  assert.match(shown, /Scout: Type "Allow" into \[e1\]/);
  assert.match(shown, /hidden characters\) into/);
  assert.doesNotMatch(shown, /s3cret-pass/);
  assert.doesNotMatch(shown, /Golem test page/);
  assert.match(shown, /denied: The tab moved to another site/);
  say(`  activity log: ${await log.locator('li').count()} actions, password masked`);
}

async function golemDrivesTheTab(world: World): Promise<void> {
  await setAllowAll(world, false);
  await until(
    () => world.hub.list()[0]?.tabs.some((tab) => tab.url === world.siteUrl) === true,
    'the panel to list the test tab',
  );
  const tab = world.hub.list()[0]?.tabs.find((entry) => entry.url === world.siteUrl);
  assert.ok(tab !== undefined);

  const step = async (
    name: string,
    args: Record<string, unknown>,
    choice: 'Allow once' | 'Deny' = 'Allow once',
  ): Promise<ToolAnswer> => {
    const call = callTabTool(
      world.hub,
      world.botId,
      { name, arguments: { tab: tab.id, ...args } },
      { botName: 'Tab Pilot' },
    ) as Promise<ToolAnswer>;
    const card = world.panel.locator('.tab-ask');
    await card.getByRole('button', { name: choice }).click({ timeout: 10_000 });
    const answer = await call;
    say(`  ${name} (${choice}): ${textOf(answer).split('\n')[0]}`);
    return answer;
  };

  const pending = callTabTool(
    world.hub,
    world.botId,
    { name: 'tab_type', arguments: { tab: tab.id, target: { ref: 'e1' }, text: 'x' } },
    { botName: 'Tab Pilot' },
  ) as Promise<ToolAnswer>;
  const card = world.panel.locator('.tab-ask');
  await card.waitFor();
  assert.match((await card.textContent()) ?? '', /Tab Pilot wants to use this browser/);
  assert.match((await card.textContent()) ?? '', /Type "x" into \[e1\]/);
  assert.match((await card.textContent()) ?? '', /Test shop/);
  assert.equal(await card.getByRole('button', { name: /always/i }).count(), 0);
  await card.getByRole('button', { name: 'Deny' }).click();
  const denied = await pending;
  assert.equal(denied.isError, true);
  assert.match(textOf(denied), /^denied: /);
  assert.equal(await world.web.inputValue('#name'), '', 'a denied command never ran');

  const snapshot = textOf(await step('tab_snapshot', {}));
  assert.match(snapshot, /\[e1\] input text "Name"/);
  assert.match(snapshot, /\(password field\)/);
  assert.doesNotMatch(snapshot, /hunter2/);
  const greet = /\[(e\d+)\] button "Greet"/.exec(snapshot)?.[1];
  assert.ok(greet !== undefined);

  assert.match(textOf(await step('tab_type', { target: { ref: 'e1' }, text: 'Golem' })), /Typed 5/);
  assert.equal(await world.web.inputValue('#name'), 'Golem');
  assert.match(
    textOf(await step('tab_click', { target: { ref: greet } })),
    /Clicked button "Greet"/,
  );
  assert.match(textOf(await step('tab_wait_for', { text: 'Hello Golem' })), /shows "Hello Golem"/);
  assert.match(textOf(await step('tab_press', { key: 'Tab' })), /Pressed Tab/);
  assert.match(textOf(await step('tab_scroll', { dy: 200 })), /Scrolled to/);
  const shot = await step('tab_screenshot', {});
  assert.equal(shot.content[1]?.type, 'image');
  assert.ok((shot.content[1]?.data?.length ?? 0) > 1_000);
  assert.match(textOf(await step('tab_navigate', { url: `${world.siteUrl}next` })), /Next page/);
  assert.match(textOf(await step('tab_back', {})), /Test shop/);
  assert.match(textOf(await step('tab_forward', {})), /Next page/);
  assert.match(textOf(await step('tab_reload', {})), /Next page/);
  assert.match(textOf(await step('tab_close', {})), /Closed the tab/);

  const open = callTabTool(
    world.hub,
    world.botId,
    { name: 'tab_open', arguments: { url: world.siteUrl } },
    { botName: 'Tab Pilot' },
  ) as Promise<ToolAnswer>;
  await world.panel.locator('.tab-ask').getByRole('button', { name: 'Allow once' }).click();
  assert.match(textOf(await open), /Opened .* in a new tab/);
  say('  tab_open (Allow once): opened');
}

async function rightClickSendsAtOnce(world: World): Promise<void> {
  const web = world.context.pages().find((page) => page.url() === world.siteUrl);
  assert.ok(web !== undefined, 'the tab tab_open opened');
  const text = await web.innerText('body');
  const before = (world.store.listMessages(world.botId) ?? []).length;
  await world.worker.evaluate(
    async ({ url, text }) => {
      const [tab] = await chrome.tabs.query({ url });
      await chrome.storage.session.set({
        capturedPage: {
          url: tab?.url ?? url,
          title: tab?.title ?? '',
          selection: '',
          text,
          textReadable: true,
          capturedAt: new Date().toISOString(),
          autoSend: true,
        },
      });
    },
    { url: world.siteUrl, text },
  );
  await until(
    () => (world.store.listMessages(world.botId) ?? []).length >= before + 2,
    'the right-click page and its reply',
  );
  const sent = (world.store.listMessages(world.botId) ?? []).find(
    (message) => message.role === 'user' && message.content.includes('Golem test page'),
  );
  assert.ok(sent !== undefined, 'the page was sent with no Enter');
  assert.match(sent.content, /The owner sent this page from the browser\./);
  say('  right-click page sent with no Enter');
}

async function screenshotAndFile(world: World): Promise<void> {
  const web = world.context.pages().find((page) => page.url() === world.siteUrl);
  await web?.bringToFront();
  await world.panel.click('button[aria-label="Attach a screenshot of the visible tab"]');
  await world.panel.waitForSelector('.file-chip', { timeout: 15_000 });
  await world.panel.fill('textarea', 'What is on this page?');
  await world.panel.click('button.primary');
  const csv = path.join(world.dir, 'q3.csv');
  await writeFile(csv, 'region,total\nnorth,12\n');
  await until(
    () =>
      (world.store.listMessages(world.botId) ?? []).some((message) =>
        (message.attachments ?? []).some((file) => file.kind === 'image'),
      ),
    'the screenshot on a stored message',
    15_000,
  );
  await world.panel.waitForSelector('.attachment-image');
  await until(
    () => (world.store.listMessages(world.botId) ?? []).at(-1)?.role === 'assistant',
    'the reply to the screenshot',
  );
  await world.panel.setInputFiles('input[type=file]', csv);
  await world.panel.waitForFunction(() =>
    document.querySelector('.file-chip')?.textContent?.includes('q3.csv'),
  );
  await world.panel.click('button.primary');
  await until(
    () =>
      (world.store.listMessages(world.botId) ?? []).some((message) =>
        (message.attachments ?? []).some((file) => file.name === 'q3.csv' && file.kind === 'file'),
      ),
    'the file on a stored message',
  );
  await world.panel.waitForSelector('a.file-chip.sent');
  say('  screenshot and file stored as attachments');
}

async function liveSync(world: World): Promise<void> {
  const phone = await pair(world.baseUrl, 'Phone', 'ios');
  await postJson(
    `${world.baseUrl}/v1/bots/${world.botId}/messages`,
    { content: 'Sent from my phone' },
    phone.token,
  );
  const started = Date.now();
  await world.panel.waitForFunction(
    () =>
      [...document.querySelectorAll('.message.assistant')].some((node) =>
        node.textContent?.includes('Sent from my phone'),
      ),
    null,
    { timeout: 10_000 },
  );
  say(`  phone message and reply shown live in ${Date.now() - started} ms`);
}

const world = await start();
let failed = false;
let index = 0;
try {
  for (const [name, run] of [
    ['with Allow all tab actions, a golem drives the tab with no card', allowAllRunsWithNoCard],
    ['with it off, each action is allowed or denied in the panel', golemDrivesTheTab],
    ['the right-click page sends at once', rightClickSendsAtOnce],
    ['a screenshot and a file go as attachments', screenshotAndFile],
    ['messages from another device appear live', liveSync],
  ] as const) {
    say(`▶ ${name}`);
    await run(world);
    const shots = process.env.FAUVE_E2E_SHOTS;
    if (shots !== undefined) {
      await world.panel.screenshot({ path: path.join(shots, `${index + 1}.png`) });
    }
    index += 1;
    say(`✔ ${name}`);
  }
} catch (error) {
  failed = true;
  say(`✖ ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  await world.panel
    .screenshot({ path: path.join(tmpdir(), 'fauve-e2e-failure.png') })
    .catch(() => undefined);
} finally {
  await world.close();
}
say(failed ? 'e2e failed' : 'e2e passed: 5 scenarios');
process.exit(failed ? 1 : 0);
