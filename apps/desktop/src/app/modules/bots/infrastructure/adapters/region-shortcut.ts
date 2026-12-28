import { translate } from '@/core/i18n';
import { Injectable, signal, inject, DestroyRef } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { ClientShortcuts } from '@/core/client-shortcuts';

@Injectable()
export class RegionShortcut {
  readonly keys = inject(ClientShortcuts);
  readonly supported = this.keys.supported;
  readonly enabled = this.keys.enabled;
  readonly failure = this.keys.error;
  readonly image = signal<ImageBitmap | null>(null);
  private generation = 0;
  private capturing = false;
  private closed = false;
  constructor() {
    const destroy = inject(DestroyRef);
    if (!this.supported) return;
    const listener = getCurrentWebviewWindow().listen('mascot://select', () => void this.select());
    void listener
      .then(() => {
        if (!this.closed) void this.keys.mount(true);
      })
      .catch(() => this.failure.set(translate('Shortcut unavailable.')));
    destroy.onDestroy(() => {
      this.closed = true;
      this.clear();
      void listener.then((stop) => stop()).catch(() => undefined);
      void this.keys.mount(false);
    });
  }
  async toggle(enabled: boolean) {
    if ((await this.keys.save('region', this.keys.binding('region'), enabled)) && !enabled)
      this.clear();
  }
  clear() {
    this.generation++;
    this.image()?.close();
    this.image.set(null);
  }
  private async select() {
    if (!this.enabled() || this.closed || this.capturing || this.image()) return;
    this.capturing = true;
    const generation = this.generation;
    try {
      const bytes = await invoke<ArrayBuffer>('region_select');
      if (!bytes.byteLength || generation !== this.generation) return;
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      if (this.generation === generation) this.image.set(bitmap);
      else bitmap.close();
    } catch {
      this.failure.set(
        this.keys.apple
          ? translate('Could not read the selection. Check Screen Recording in macOS.')
          : translate('Could not read the selection. Try again on the active desktop.'),
      );
    } finally {
      this.capturing = false;
    }
  }
}
