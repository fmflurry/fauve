import { Injectable } from '@angular/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { EMPTY, Observable, fromEvent, map } from 'rxjs';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';

@Injectable()
export class BrowserFullscreenAdapter extends FullscreenPort {
  enter(): void {
    const root = document.documentElement;
    if (root.requestFullscreen === undefined || document.fullscreenElement !== null) {
      return;
    }
    void root.requestFullscreen().catch(() => undefined);
  }

  exit(): void {
    if (document.fullscreenElement === null) {
      return;
    }
    void document.exitFullscreen().catch(() => undefined);
  }

  changes(): Observable<boolean> {
    return fromEvent(document, 'fullscreenchange').pipe(
      map(() => document.fullscreenElement !== null),
    );
  }
}

@Injectable()
export class TauriFullscreenAdapter extends FullscreenPort {
  enter(): void {
    void getCurrentWebviewWindow()
      .setFullscreen(true)
      .catch(() => undefined);
  }

  exit(): void {
    void getCurrentWebviewWindow()
      .setFullscreen(false)
      .catch(() => undefined);
  }

  changes(): Observable<boolean> {
    return EMPTY;
  }
}
