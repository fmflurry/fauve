import { defineConfig, devices } from '@playwright/test';

const gatewayDataDir = '/tmp/fauve-e2e';
const gatewayUrl = new URL(process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937');

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  workers: 2,
  use: {
    baseURL: 'http://127.0.0.1:4200',
    // Behind the companion, the golem list is the workshop. Only companion.spec.ts comes in front.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: 'http://127.0.0.1:4200',
          localStorage: [{ name: 'fauve.entry', value: 'workshop' }],
        },
      ],
    },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /\.webkit\.spec\.ts/ },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      testMatch: /(composer-.*|mail-link|audio-player|computer-viewer|language)\.spec\.ts/,
    },
    {
      name: 'webkit-phone',
      // On hosted Linux the phone renders in software. Allow multi-screen journeys
      // to finish without extending the deadline for each individual assertion.
      timeout: process.env['CI'] ? 240_000 : 30_000,
      expect: { timeout: process.env['CI'] ? 12_000 : 5_000 },
      use: {
        ...devices['iPhone 13'],
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
      testMatch:
        /(.*-phone\.webkit|companion-results|companion-activity|bookmarks|personal-follow-ups)\.spec\.ts/,
    },
  ],
  webServer: [
    {
      command: `rm -rf ${gatewayDataDir} && mkdir -p ${gatewayDataDir} && pnpm --filter @fauve/gateway exec tsx src/index.ts`,
      cwd: '../..',
      url: `${gatewayUrl.origin}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        NODE_OPTIONS: '--experimental-sqlite',
        FAUVE_DATA_DIR: gatewayDataDir,
        FAUVE_HOST: '127.0.0.1',
        FAUVE_PORT: gatewayUrl.port,
        FAUVE_PROVIDER: 'echo',
        FAUVE_SHOPPING_MODEL: 'off',
        FAUVE_BROWSER_DRIVER: 'fake',
        FAUVE_SCHEDULER: 'off',
        FAUVE_AUTONOMOUS: 'off',
        FAUVE_RATE_LIMIT_MAX: '1000',
      },
    },
    {
      // Measure typing and scrolling with the same optimizations as the shipped app.
      command: 'pnpm start --configuration production --no-prebundle --no-hmr',
      url: 'http://127.0.0.1:4200',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
