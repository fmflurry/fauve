import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '../../..');

describe('Fauve display name', () => {
  it('names the window, the Tauri product, and the phone app Fauve', () => {
    const html = readFileSync(join(root, 'apps/desktop/src/index.html'), 'utf8');
    const bootstrap = readFileSync(join(root, 'apps/desktop/src/main.ts'), 'utf8');
    const tauri = JSON.parse(
      readFileSync(join(root, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'),
    );
    const expo = JSON.parse(readFileSync(join(root, 'apps/mobile/app.json'), 'utf8'));
    const screen = readFileSync(join(root, 'apps/mobile/App.tsx'), 'utf8');

    expect(html).toContain('<title>Fauve</title>');
    expect(bootstrap).toContain('Fauve failed to start');
    expect(tauri.productName).toBe('Fauve');
    expect(tauri.app.windows[0].title).toBe('Fauve');
    expect(tauri.identifier).toBe('app.fauve.desktop');
    expect(expo.expo.name).toBe('Fauve');
    expect(expo.expo.slug).toBe('fauve');
    expect(expo.expo.ios.bundleIdentifier).toBe('app.fauve.mobile');
    expect(expo.expo.android.package).toBe('app.fauve.mobile');
    expect(screen).toContain('>Fauve<');
  });
});
