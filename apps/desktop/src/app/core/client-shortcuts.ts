import { translate } from '@/core/i18n';
import { shortcutDefaults, shortcutFrom } from './shortcut-rules';
export { shortcutDefaults, shortcutFrom } from './shortcut-rules';
import { Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '@/connection/gateway-connection';

export const shortcutNames = {
  get region() {
    return translate('Ask about a selection');
  },
  get settings() {
    return translate('Open Settings');
  },
  get search() {
    return translate('Search everything');
  },
  get sidebar() {
    return translate('Show or hide the side panel');
  },
} as const;
export type ShortcutId = keyof typeof shortcutNames;
const actions = Object.keys(shortcutNames) as ShortcutId[];
const preference = 'fauve.client-shortcuts';
const regionEnabled = 'fauve.ask-region';

function valid(chord: string, apple: boolean) {
  if (
    !/^(?=Ctrl|Alt|(?:Shift\+)?Super)(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Super\+)?(?:[A-Z0-9]|Space|Comma)$/.test(
      chord,
    )
  )
    return false;
  if (!apple && (chord.includes('Super') || chord === 'Alt+Space')) return false;
  if (apple && chord === 'Super+Space') return false;
  return !/^(?:Ctrl|Super)\+[ACVXZYWQIU]$/.test(chord);
}
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

@Injectable({ providedIn: 'root' })
export class ClientShortcuts {
  readonly apple = /Mac|iPhone|iPad/.test(navigator.userAgent);
  readonly supported = isTauriRuntime() && /Macintosh|Windows NT/.test(navigator.userAgent);
  readonly defaults = shortcutDefaults(this.apple);
  readonly actions = actions.filter((id) => id !== 'region' || this.supported);
  readonly enabled = signal(this.supported && read(regionEnabled) === 'on');
  readonly error = signal('');
  readonly busy = signal(false);
  private readonly values = signal(this.restore());
  private physicalCode = read('fauve.selection-code') ?? '';
  private mounted = false;
  private queue = Promise.resolve();

  binding(id: ShortcutId) {
    return this.values()[id];
  }
  label(id: ShortcutId) {
    return this.format(this.binding(id));
  }
  format(chord: string) {
    const symbols: Record<string, string> = { Super: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };
    return chord
      .split('+')
      .map((k) => (k === 'Comma' ? ',' : this.apple ? (symbols[k] ?? k) : k))
      .join(this.apple ? ' ' : ' + ');
  }
  matches(id: ShortcutId, event: KeyboardEvent) {
    const actual = shortcutFrom(event);
    return actual !== null && this.aliases(id, this.binding(id)).includes(actual);
  }
  private aliases(id: ShortcutId, chord: string) {
    // Older clients accept both Ctrl and Command for these two defaults.
    if ((id === 'settings' || id === 'sidebar') && chord === this.defaults[id]) {
      return ['Ctrl+' + chord.split('+').at(-1), 'Super+' + chord.split('+').at(-1)];
    }
    return [chord];
  }
  private collision(id: ShortcutId, chord: string, values: Record<ShortcutId, string>) {
    return this.actions.find(
      (other) =>
        other !== id &&
        this.aliases(other, values[other]).some((c) => this.aliases(id, chord).includes(c)),
    );
  }
  private restore() {
    try {
      const data: unknown = JSON.parse(read(preference) ?? '{}');
      if (!data || typeof data !== 'object') return this.defaults;
      const values = { ...this.defaults };
      for (const id of this.actions) {
        const value = (data as Record<string, unknown>)[id];
        if (typeof value === 'string' && valid(value, this.apple)) values[id] = value;
      }
      return this.actions.some((id) => this.collision(id, values[id], values))
        ? this.defaults
        : values;
    } catch {
      return this.defaults;
    }
  }
  reset(id: ShortcutId) {
    return this.save(id, this.defaults[id], this.enabled(), '');
  }
  async save(
    id: ShortcutId,
    chord: string,
    enabled = this.enabled(),
    code = chord === this.binding('region') ? this.physicalCode : '',
  ) {
    if (this.busy()) return false;
    this.error.set('');
    if (!this.actions.includes(id) || !valid(chord, this.apple)) {
      this.error.set(
        translate('Choose a different combination. This shortcut is reserved or unsupported.'),
      );
      return false;
    }
    const other = this.collision(id, chord, this.values());
    if (other) {
      this.error.set(translate('Shortcut already used by ') + shortcutNames[other] + '.');
      return false;
    }
    if (id === 'region') {
      this.busy.set(true);
      try {
        await this.schedule(() => this.register(chord, enabled, true, code));
      } catch {
        this.error.set(translate('Shortcut unavailable. Try another combination.'));
        return false;
      } finally {
        this.busy.set(false);
      }
      this.physicalCode = code;
      this.enabled.set(enabled);
    }
    this.values.update((values) => ({ ...values, [id]: chord }));
    try {
      localStorage.setItem(preference, JSON.stringify(this.values()));
      if (id === 'region') {
        localStorage.setItem('fauve.selection-code', code);
        localStorage.setItem(regionEnabled, enabled ? 'on' : 'off');
      }
    } catch {
      this.error.set(translate('Storage unavailable. This change only applies until reload.'));
    }
    return true;
  }
  async mount(active: boolean) {
    if (!this.supported) return;
    this.mounted = active;
    try {
      await this.schedule(() => this.register(this.binding('region'), this.enabled(), false));
    } catch {
      this.error.set(
        translate(
          'Shortcut unavailable. Choose another combination in Settings → General → Keyboard.',
        ),
      );
    }
  }
  private schedule(task: () => Promise<void>) {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }
  private register(chord: string, enabled: boolean, check: boolean, code = this.physicalCode) {
    // macOS registers physical ANSI key positions. Keep the typed label for non-US layouts.
    let accelerator = chord;
    if (this.apple && code) {
      const physical = /^(Key[A-Z]|Digit[0-9])$/.test(code) ? code.slice(-1) : code;
      if (!/^(?:Space|Comma|Semicolon|[A-Z0-9])$/.test(physical))
        throw new Error(translate('Unsupported key'));
      accelerator = chord.slice(0, chord.lastIndexOf('+') + 1) + physical;
    }
    return invoke<void>('region_shortcut', {
      accelerator,
      enabled: enabled && this.mounted,
      probe: check && enabled && !this.mounted,
    });
  }
}
