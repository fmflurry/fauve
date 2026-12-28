import { Injectable, signal } from '@angular/core';
import { youtubeVideo, type UiValue, type YoutubeVideo } from '@fauve/shared';

export type PlayingVideo = YoutubeVideo & { readonly title: string | null };

export function youtubeEmbedUrl(gatewayUrl: string, video: YoutubeVideo): string | null {
  let base: URL;
  try {
    base = new URL(gatewayUrl);
  } catch {
    return null;
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    return null;
  }
  const path = `${base.pathname.replace(/\/+$/, '')}/embed/youtube/${encodeURIComponent(video.id)}`;
  const url = new URL(path, base.origin);
  if (video.start > 0) {
    url.searchParams.set('start', String(video.start));
  }
  return url.toString();
}

export function watchUrl(video: YoutubeVideo): string {
  const start = video.start > 0 ? `&t=${video.start}s` : '';
  return `https://www.youtube.com/watch?v=${video.id}${start}`;
}

export function startLabel(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

@Injectable({ providedIn: 'root' })
export class QuickPlay {
  private readonly playing = signal<PlayingVideo | null>(null);
  readonly current = this.playing.asReadonly();
  private readonly large = signal(false);
  readonly expanded = this.large.asReadonly();

  play(video: YoutubeVideo, title: string | null = null): void {
    this.playing.set({ ...video, title });
  }

  playLink(link: string, title: string | null = null): boolean {
    const video = youtubeVideo(link);
    if (video === null) {
      return false;
    }
    this.play(video, title);
    return true;
  }

  stop(): void {
    this.playing.set(null);
    this.large.set(false);
  }

  toggleExpanded(): void {
    this.large.update((large) => !large);
  }

  isPlaying(id: string): boolean {
    return this.playing()?.id === id;
  }
}

const statesMax = 200;

@Injectable({ providedIn: 'root' })
export class InterfaceStates {
  private readonly states = new Map<string, Readonly<Record<string, UiValue>>>();

  get(key: string): Readonly<Record<string, UiValue>> | undefined {
    return this.states.get(key);
  }

  set(key: string, state: Readonly<Record<string, UiValue>>): void {
    this.states.delete(key);
    this.states.set(key, state);
    if (this.states.size > statesMax) {
      const oldest = this.states.keys().next().value;
      if (oldest !== undefined) {
        this.states.delete(oldest);
      }
    }
  }
}
