import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createLogger, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export type BuildTarget = 'chrome' | 'firefox';

export const manifest = {
  manifest_version: 3,
  name: 'Fauve',
  description: 'Chat with an agent beside any page, and send it the page you are reading.',
  version,
  minimum_chrome_version: '116',
  action: { default_title: 'Open Fauve' },
  side_panel: { default_path: 'sidepanel.html' },
  background: { service_worker: 'background.js', type: 'module' },
  permissions: [
    'sidePanel',
    'storage',
    'contextMenus',
    'scripting',
    'activeTab',
    'tabs',
    'tabGroups',
    'debugger',
  ],
  optional_host_permissions: ['http://*/*', 'https://*/*'],
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'self'",
  },
};

export const firefoxAddonId = 'fauve@fauve.extension';

export const firefoxManifest = {
  manifest_version: 3,
  name: manifest.name,
  description: manifest.description,
  version,
  action: manifest.action,
  sidebar_action: {
    default_title: 'Fauve',
    default_panel: 'sidepanel.html',
    open_at_install: false,
  },
  background: { scripts: ['background.js'], type: 'module' },
  permissions: manifest.permissions.filter(
    (permission) => permission !== 'sidePanel' && permission !== 'debugger',
  ),
  optional_host_permissions: [...manifest.optional_host_permissions, '<all_urls>'],
  content_security_policy: manifest.content_security_policy,
  browser_specific_settings: {
    gecko: {
      id: firefoxAddonId,
      strict_min_version: '140.0',
      data_collection_permissions: { required: ['none'] },
    },
  },
};

export function manifestFor(target: BuildTarget): object {
  return target === 'firefox' ? firefoxManifest : manifest;
}

function emitManifest(target: BuildTarget): Plugin {
  return {
    name: 'fauve-manifest',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: `${JSON.stringify(manifestFor(target), null, 2)}\n`,
      });
    },
  };
}

function buildLogger() {
  const logger = createLogger();
  const fail = (message: string): never => {
    throw new Error(message);
  };
  logger.warn = fail;
  logger.warnOnce = fail;
  return logger;
}

export default defineConfig(({ mode, command }) => {
  const target: BuildTarget = mode === 'firefox' ? 'firefox' : 'chrome';
  const firefox = target === 'firefox';
  return {
    root,
    customLogger: command === 'build' ? buildLogger() : undefined,
    base: './',
    plugins: [emitManifest(target)],
    build: {
      outDir: firefox ? 'dist-firefox' : 'dist',
      emptyOutDir: true,
      target: firefox ? 'firefox140' : 'chrome116',
      assetsInlineLimit: 0,
      modulePreload: false,
      rolldownOptions: {
        input: {
          sidepanel: `${root}sidepanel.html`,
          microphone: `${root}microphone.html`,
          background: `${root}src/${firefox ? 'background-firefox' : 'background'}.ts`,
        },
        output: {
          entryFileNames: (chunk) =>
            chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
        },
      },
    },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.ts'],
    },
  };
});
