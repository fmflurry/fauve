import { Injectable, effect, signal } from '@angular/core';
import { themeById, themeVariables, type Theme, type ThemeColors } from '@/core/themes';

export type SendShortcut = 'enter' | 'mod-enter';
export type CodeLines = 'wrap' | 'scroll';
export type ImageSize = 'small' | 'full' | 'hidden';
export const mailApps = ['outlook', 'apple-mail', 'web'] as const;
export type MailApp = (typeof mailApps)[number];

export const interfaceSizes = [90, 100, 110, 125] as const;
export type InterfaceSize = (typeof interfaceSizes)[number];

const sizeKey = 'fauve.interfaceSize';
const shortcutKey = 'fauve.sendShortcut';
const timesKey = 'fauve.showTimes';
const codeLinesKey = 'fauve.codeLines';
const themeKey = 'fauve.theme';
const imageSizeKey = 'fauve.imageSize';
const discreetKey = 'fauve.discreetGolems';
const foldedRoutinesKey = 'fauve.foldedRoutines';
const vimKeysKey = 'fauve.vimKeys';
const mailAppKey = 'fauve.mailApp';

@Injectable({ providedIn: 'root' })
export class Preferences {
  readonly interfaceSize = signal<InterfaceSize>(readSize());
  readonly sendShortcut = signal<SendShortcut>(readShortcut());
  readonly showTimes = signal(read(timesKey) === 'true');
  readonly codeLines = signal<CodeLines>(read(codeLinesKey) === 'scroll' ? 'scroll' : 'wrap');
  readonly theme = signal<Theme>(themeById(read(themeKey)));
  readonly discreetGolems = signal(read(discreetKey) === 'true');
  readonly foldedRoutines = signal(read(foldedRoutinesKey) === 'true');
  readonly imageSize = signal<ImageSize>(readImageSize());
  readonly vimKeys = signal(read(vimKeysKey) === 'true');
  readonly mailApp = signal<MailApp>(readMailApp());

  constructor() {
    effect(() => {
      const size = this.interfaceSize();
      document.documentElement.style.fontSize = size === 100 ? '' : `${size}%`;
      store(sizeKey, String(size));
    });
    effect(() => store(shortcutKey, this.sendShortcut()));
    effect(() => store(timesKey, String(this.showTimes())));
    effect(() => store(discreetKey, String(this.discreetGolems())));
    effect(() => store(foldedRoutinesKey, String(this.foldedRoutines())));
    effect(() => store(imageSizeKey, this.imageSize()));
    effect(() => store(vimKeysKey, String(this.vimKeys())));
    effect(() => store(mailAppKey, this.mailApp()));
    effect(() => {
      const lines = this.codeLines();
      document.documentElement.dataset['codeLines'] = lines;
      store(codeLinesKey, lines);
    });
    effect(() => {
      const theme = this.theme();
      applyTheme(theme);
      store(themeKey, theme.id);
    });
  }

  allowsLiveChannels(server: string | null, url: string): boolean {
    return read('fauve.liveChannels.' + JSON.stringify([server, url])) === 'allowed';
  }

  allowLiveChannels(server: string | null, url: string): void {
    store('fauve.liveChannels.' + JSON.stringify([server, url]), 'allowed');
  }

  sends(event: KeyboardEvent): boolean {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) {
      return false;
    }
    return this.sendShortcut() === 'enter' || event.metaKey || event.ctrlKey;
  }
}

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  for (const [key, variable] of Object.entries(themeVariables) as [
    Exclude<keyof ThemeColors, 'bubble'>,
    string,
  ][]) {
    root.style.setProperty(variable, theme.colors[key]);
  }
  root.dataset['theme'] = theme.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.colors.bg);
}

function readSize(): InterfaceSize {
  const stored = Number(read(sizeKey));
  return interfaceSizes.find((size) => size === stored) ?? 100;
}

function readShortcut(): SendShortcut {
  return read(shortcutKey) === 'mod-enter' ? 'mod-enter' : 'enter';
}

function readImageSize(): ImageSize {
  const stored = read(imageSizeKey);
  return stored === 'full' || stored === 'hidden' ? stored : 'small';
}

function readMailApp(): MailApp {
  const stored = read(mailAppKey);
  return mailApps.find((app) => app === stored) ?? 'outlook';
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept for this session only.
  }
}
