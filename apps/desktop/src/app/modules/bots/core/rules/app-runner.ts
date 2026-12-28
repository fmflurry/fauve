import type { ThemeColors } from '@/core/themes';

export const appHeightMin = 120;
export const appHeightMax = 900;

export function appRunnerUrl(gatewayUrl: string): string | null {
  let base: URL;
  try {
    base = new URL(gatewayUrl);
  } catch {
    return null;
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    return null;
  }
  return new URL(`${base.pathname.replace(/\/+$/, '')}/embed/app`, base.origin).toString();
}

export function clampAppHeight(value: unknown): number {
  const height = typeof value === 'number' && Number.isFinite(value) ? Math.ceil(value) : 0;
  return Math.max(appHeightMin, Math.min(appHeightMax, height));
}

export function appTheme(colors: ThemeColors): Record<string, string> {
  return {
    '--fauve-bg': colors.bg,
    '--fauve-panel': colors.bgRaised,
    '--fauve-text': colors.text,
    '--fauve-muted': colors.muted,
    '--fauve-accent': colors.accent,
    '--fauve-on-accent': colors.onAccent,
  };
}
