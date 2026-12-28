import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class NowPlaying {
  private current: HTMLMediaElement | null = null;

  claim(element: HTMLMediaElement): void {
    if (this.current !== null && this.current !== element && !this.current.paused) {
      this.current.pause();
    }
    this.current = element;
  }

  release(element: HTMLMediaElement): void {
    if (this.current === element) {
      this.current = null;
    }
  }
}
