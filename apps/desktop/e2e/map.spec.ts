import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type Request } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;
const liveTiles = process.env['FAUVE_E2E_LIVE_TILES'] === '1';
const tileUrl = /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/;
const tauriCsp = (
  JSON.parse(readFileSync(path.join(__dirname, '../src-tauri/tauri.conf.json'), 'utf8')) as {
    app: { security: { csp: string } };
  }
).app.security.csp;
const stubTile = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGO4c+cOAAWAAr/HHz24AAAAAElFTkSuQmCC',
  'base64',
);

const mapsSearch = (place: string): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
const scarpeSite = 'https://www.cave-de-la-scarpe.example/';

const cavistes = {
  ui: [
    {
      type: 'map',
      legend: [
        { group: 'gm', label: 'Gault&Millau pick', color: '#b03a2e' },
        { group: 'nature', label: 'Natural wine', color: '#2e7d32' },
        { group: 'other', label: 'Other', color: '#5d6d7e' },
      ],
      markers: [
        {
          lat: 50.4486,
          lng: 3.4281,
          label: 'Cave de la Scarpe',
          group: 'gm',
          detail: 'Saint-Amand-les-Eaux · Loire and Burgundy',
          url: scarpeSite,
        },
        {
          lat: 50.4441,
          lng: 3.4352,
          label: 'Le Verre Vivant',
          group: 'nature',
          detail: 'Saint-Amand-les-Eaux · natural and low-sulphite wines',
          url: mapsSearch('Le Verre Vivant Saint-Amand-les-Eaux'),
        },
        {
          lat: 50.4523,
          lng: 3.4196,
          label: 'Les Thermes du Vin',
          group: 'other',
          detail: 'Saint-Amand-les-Eaux · wine and beer',
          url: 'javascript:alert(1)',
        },
        {
          lat: 50.4741,
          lng: 3.2432,
          label: 'La Cave d’Orchies',
          group: 'gm',
          detail: 'Orchies · Bordeaux and Rhône',
          url: mapsSearch('La Cave d’Orchies Orchies'),
        },
        {
          lat: 50.4712,
          lng: 3.2368,
          label: 'Raisins Libres',
          group: 'nature',
          detail: 'Orchies · natural wine bar and shop',
          url: mapsSearch('Raisins Libres Orchies'),
        },
        {
          lat: 50.4779,
          lng: 3.2501,
          label: 'Au Tonneau Pévèlois',
          group: 'other',
          detail: 'Orchies · spirits and wine',
          url: mapsSearch('Au Tonneau Pévèlois Orchies'),
        },
        {
          lat: 50.4253,
          lng: 3.3601,
          label: 'Le Cellier de Raismes',
          group: 'other',
          detail: 'Raismes',
          url: mapsSearch('Le Cellier de Raismes Raismes'),
        },
        {
          lat: 50.4635,
          lng: 3.3392,
          label: 'Vignes et Terroirs',
          group: 'gm',
          detail: 'Rumegies road',
          url: mapsSearch('Vignes et Terroirs Rumegies'),
        },
        {
          lat: 50.4962,
          lng: 3.3304,
          label: 'La Bouteille Nue',
          group: 'nature',
          detail: 'Nomain · natural wine',
          url: mapsSearch('La Bouteille Nue Nomain'),
        },
        {
          lat: 50.4398,
          lng: 3.2975,
          label: 'Cave du Marais',
          group: 'other',
          detail: 'Beuvry-la-Forêt',
          url: mapsSearch('Cave du Marais Beuvry-la-Forêt'),
        },
        { lat: 95.2, lng: 3.3, label: 'Out of range', group: 'other' },
      ],
    },
  ],
};

type TileLog = { readonly url: string; status: number | 'failed'; readonly referer: string };

async function openWithTauriCsp(page: Page, violations: string[]): Promise<void> {
  await page.route(
    (url) => url.origin === 'http://127.0.0.1:4200' && !url.pathname.includes('.'),
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': tauriCsp },
      });
    },
  );
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  await page.exposeFunction('reportCspViolation', (line: string) => violations.push(line));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { reportCspViolation(line: string): void })
        .reportCspViolation;
      report(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
}

function logTiles(page: Page): TileLog[] {
  const tiles: TileLog[] = [];
  const entry = (request: Request): TileLog | undefined =>
    tiles.find((tile) => tile.url === request.url() && tile.status === 0);
  page.on('request', (request) => {
    if (tileUrl.test(request.url())) {
      tiles.push({ url: request.url(), status: 0, referer: request.headers()['referer'] ?? '' });
    }
  });
  page.on('requestfinished', async (request) => {
    const tile = entry(request);
    if (tile !== undefined) {
      tile.status = (await request.response())?.status() ?? 'failed';
    }
  });
  page.on('requestfailed', (request) => {
    const tile = entry(request);
    if (tile !== undefined) {
      tile.status = 'failed';
    }
  });
  return tiles;
}

const cavistesOnDemand = {
  state: { show: false, places: cavistes.ui[0]!.markers },
  ui: [
    { type: 'toggle', bind: 'show', label: 'Show the cavistes' },
    { type: 'map', legend: cavistes.ui[0]!.legend, markers: '{show ? places : []}' },
  ],
};

async function sendMap(page: Page, name: string, spec: object = cavistes): Promise<void> {
  const golem = name + ' ' + randomUUID().slice(0, 8);
  await page.getByRole('button', { name: 'Add agent' }).click();
  await page.getByLabel('Agent name').fill(golem);
  await page.getByRole('button', { name: 'Create agent' }).click();
  await page.locator('aside').getByRole('button', { name: golem, exact: true }).click();
  await page
    .getByLabel('Message', { exact: true })
    .fill(`Les cavistes\n\`\`\`fauve-ui\n${JSON.stringify(spec)}\n\`\`\``);
  await page.getByRole('button', { name: 'Send' }).click();
}

async function tilesSettled(page: Page, tiles: TileLog[]): Promise<void> {
  await expect.poll(() => tiles.length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect.poll(() => tiles.every((tile) => tile.status !== 0), { timeout: 20_000 }).toBe(true);
  await expect
    .poll(() =>
      page
        .locator('img.leaflet-tile')
        .evaluateAll((imgs) => imgs.every((img) => (img as HTMLImageElement).complete)),
    )
    .toBe(true);
}

test.use({
  viewport: { width: 1280, height: 900 },
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
});

test('draws the cavistes map on OpenStreetMap tiles under the desktop CSP', async ({ page }) => {
  const violations: string[] = [];
  const tiles = logTiles(page);
  if (!liveTiles) {
    await page.route(tileUrl, (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: stubTile }),
    );
  }
  await openWithTauriCsp(page, violations);
  await sendMap(page, 'Cavistes');

  const map = page.locator('fauve-gen-ui-map').last();
  await expect(map.locator('.leaflet-interactive')).toHaveCount(10);
  await tilesSettled(page, tiles);

  await expect(page.locator('link[data-fauve-leaflet]')).toHaveCount(1);
  const tile = map.locator('img.leaflet-tile').first();
  expect(await tile.evaluate((img) => getComputedStyle(img).position)).toBe('absolute');
  const host = await map.locator('.map-host').boundingBox();
  expect(host?.width ?? 0).toBeGreaterThan(300);
  expect(host?.height ?? 0).toBeGreaterThan(200);

  expect(tiles.filter((entry) => entry.status !== 200)).toEqual([]);
  const loaded = await map
    .locator('img.leaflet-tile')
    .evaluateAll((imgs) => imgs.filter((img) => (img as HTMLImageElement).naturalWidth > 0).length);
  expect(loaded).toBeGreaterThan(0);
  await expect(map.locator('img.leaflet-tile-loaded').first()).toBeVisible();
  await expect(map.locator('.map-host.tiles-failed')).toHaveCount(0);
  await expect(map.getByText('The map tiles did not load')).toHaveCount(0);
  await expect(map.locator('.leaflet-control-attribution')).toHaveText(
    '© OpenStreetMap contributors',
  );
  expect(violations).toEqual([]);

  test.info().annotations.push({
    type: 'tiles',
    description: JSON.stringify({
      live: liveTiles,
      requests: tiles.length,
      statuses: Object.fromEntries(
        [...new Set(tiles.map((entry) => entry.status))].map((status) => [
          status,
          tiles.filter((entry) => entry.status === status).length,
        ]),
      ),
      loadedImages: loaded,
      referers: [...new Set(tiles.map((entry) => entry.referer))],
      csp: tauriCsp,
    }),
  });
  const shot = process.env['FAUVE_E2E_MAP_SHOT'];
  if (shot !== undefined) {
    await map.locator('.leaflet-interactive').nth(1).click();
    await expect(map.locator('.fauve-map-popup')).toBeVisible();
    await page.locator('fauve-gen-ui-map').last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot });
  }
});

test('draws the tiles when the places arrive after a first render with none', async ({ page }) => {
  const violations: string[] = [];
  const tiles = logTiles(page);
  if (!liveTiles) {
    await page.route(tileUrl, (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: stubTile }),
    );
  }
  await openWithTauriCsp(page, violations);
  await sendMap(page, 'Cavistes later', cavistesOnDemand);

  const map = page.locator('fauve-gen-ui-map').last();
  await expect(map.getByText('No places to show.')).toBeVisible();
  await expect(map.locator('.map-host')).toBeHidden();
  expect(tiles).toEqual([]);

  await page.getByRole('switch', { name: 'Show the cavistes' }).last().check();
  await expect(map.locator('.leaflet-interactive')).toHaveCount(10);
  await tilesSettled(page, tiles);
  const host = await map.locator('.map-host').boundingBox();
  expect(host?.width ?? 0).toBeGreaterThan(300);
  expect(host?.height ?? 0).toBeGreaterThan(200);
  const zooms = [
    ...new Set(tiles.map((entry) => Number(new URL(entry.url).pathname.split('/')[1]))),
  ];
  expect(zooms).toHaveLength(1);
  expect(zooms[0]).toBeGreaterThanOrEqual(9);
  expect(zooms[0]).toBeLessThanOrEqual(15);
  expect(tiles.filter((entry) => entry.status !== 200)).toEqual([]);
  await expect(map.locator('img.leaflet-tile-loaded').first()).toBeVisible();
  const marker = await map.locator('.leaflet-interactive').first().boundingBox();
  expect(marker?.x ?? 0).toBeGreaterThan(host?.x ?? 0);
  expect(marker?.y ?? 0).toBeGreaterThan(host?.y ?? 0);
  await expect(map.locator('.leaflet-control-attribution')).toHaveText(
    '© OpenStreetMap contributors',
  );
  expect(violations).toEqual([]);
  test.info().annotations.push({
    type: 'tiles',
    description: JSON.stringify({ live: liveTiles, requests: tiles.length, zooms }),
  });
  const shot = process.env['FAUVE_E2E_MAP_LATER_SHOT'];
  if (shot !== undefined) {
    await map.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot });
  }
});

test('keeps the tiles when one tile fails and others load', async ({ page }) => {
  const violations: string[] = [];
  let first = true;
  await page.route(tileUrl, (route) => {
    if (first) {
      first = false;
      return route.abort('connectionreset');
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: stubTile });
  });
  const tiles = logTiles(page);
  await openWithTauriCsp(page, violations);
  await sendMap(page, 'Cavistes once');

  const map = page.locator('fauve-gen-ui-map').last();
  await tilesSettled(page, tiles);
  expect(tiles.filter((entry) => entry.status === 'failed')).toHaveLength(1);
  await expect(map.locator('img.leaflet-tile-loaded').first()).toBeVisible();
  await expect(map.locator('.map-host.tiles-failed')).toHaveCount(0);
  await expect(map.getByText('The map tiles did not load')).toHaveCount(0);
});

test('says the tiles did not load when none of them did', async ({ page }) => {
  const violations: string[] = [];
  await page.route(tileUrl, (route) => route.abort('connectionrefused'));
  const tiles = logTiles(page);
  await openWithTauriCsp(page, violations);
  await sendMap(page, 'Cavistes offline');

  const map = page.locator('fauve-gen-ui-map').last();
  await tilesSettled(page, tiles);
  await expect(map.getByText('The map tiles did not load')).toBeVisible();
  await expect(map.locator('.leaflet-interactive')).toHaveCount(10);
});

test('opens a pin with its listing link, which leaves for the browser, not the app', async ({
  page,
  context,
}) => {
  const violations: string[] = [];
  if (!liveTiles) {
    await page.route(tileUrl, (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: stubTile }),
    );
  }
  const leftFor: string[] = [];
  await context.route(/cave-de-la-scarpe\.example|google\.com/, (route) => {
    leftFor.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '' });
  });
  await openWithTauriCsp(page, violations);
  await sendMap(page, 'Cavistes links');

  const map = page.locator('ol.transcript > li.assistant fauve-gen-ui-map');
  await expect(map.locator('.leaflet-interactive')).toHaveCount(10);
  await expect(map.locator('img.leaflet-tile').first()).toHaveCSS('position', 'absolute');
  await expect(map.locator('img.leaflet-tile-loaded').first()).toHaveCSS('opacity', '1');
  await map.scrollIntoViewIfNeeded();
  const pin = map.locator('.leaflet-interactive').nth(1);
  await pin.hover();
  await expect(map.locator('.leaflet-tooltip')).toHaveText('Le Verre Vivant');
  await pin.click();
  const popup = map.locator('.fauve-map-popup');
  await expect(popup).toBeVisible();
  const link = popup.getByRole('link', { name: 'Open listing ↗' });
  await expect(link).toHaveAttribute('href', mapsSearch('Le Verre Vivant Saint-Amand-les-Eaux'));
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(await popup.evaluate((node) => node.lastElementChild?.tagName)).toBe('A');
  const shot = process.env['FAUVE_E2E_MAP_LINK_SHOT'];
  if (shot !== undefined) {
    await map.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot });
  }

  const app = page.url();
  const opened = context.waitForEvent('page');
  await link.click();
  const tab = await opened;
  await expect.poll(() => leftFor).toEqual([mapsSearch('Le Verre Vivant Saint-Amand-les-Eaux')]);
  expect(tab).not.toBe(page);
  expect(page.url()).toBe(app);
  await tab.close();

  await map.locator('.map-list summary').click();
  const listed = map.locator('.map-list li');
  await expect(listed).toHaveCount(10);
  await expect(map.locator('.map-list a')).toHaveCount(9);
  await expect(listed.first().locator('a')).toHaveAttribute('href', scarpeSite);
  await expect(listed.filter({ hasText: 'Les Thermes du Vin' }).locator('a')).toHaveCount(0);
  expect(violations).toEqual([]);
});
