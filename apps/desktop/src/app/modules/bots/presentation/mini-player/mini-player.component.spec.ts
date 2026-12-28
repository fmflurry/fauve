import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { QuickPlay } from '@/modules/bots/core/rules/quick-play';
import { YoutubeCard } from '@/modules/bots/presentation/youtube-card/youtube-card.component';
import { MiniPlayer } from './mini-player.component';

async function setup(url = 'http://127.0.0.1:4937') {
  await TestBed.configureTestingModule({
    imports: [MiniPlayer, YoutubeCard],
    providers: [{ provide: GatewayConnection, useValue: { url: signal(url) } }],
  }).compileComponents();
  const player = TestBed.createComponent(MiniPlayer);
  const card = TestBed.createComponent(YoutubeCard);
  card.componentRef.setInput('video', { id: 'dQw4w9WgXcQ', start: 90 });
  card.componentRef.setInput('title', 'A song');
  const refresh = (): void => {
    card.detectChanges();
    player.detectChanges();
  };
  refresh();
  return {
    player: player.nativeElement as HTMLElement,
    card: card.nativeElement as HTMLElement,
    refresh,
  };
}

describe('quick play', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('shows a Play card that loads nothing until pressed', async () => {
    const { card, player } = await setup();
    expect(card.querySelector('img, iframe')).toBeNull();
    expect(card.querySelector('.yt-title')?.textContent).toBe('A song');
    expect(card.querySelector('.yt-meta')?.textContent).toBe('YouTube · from 1:30');
    expect(player.querySelector('iframe')).toBeNull();
  });

  it("plays at once in the docked player, through the gateway's page, and stops", async () => {
    const { card, player, refresh } = await setup();
    card.querySelector<HTMLButtonElement>('button[aria-label="Play A song"]')?.click();
    refresh();
    const frame = player.querySelector('iframe');
    expect(frame?.getAttribute('src')).toBe(
      'http://127.0.0.1:4937/embed/youtube/dQw4w9WgXcQ?start=90',
    );
    expect(frame?.getAttribute('allow')).toContain('autoplay');
    expect(card.querySelector('.yt-card')?.classList.contains('playing')).toBe(true);

    player.querySelector<HTMLButtonElement>('button[aria-label="Larger player"]')?.click();
    refresh();
    expect(player.querySelector('.mini-player')?.classList.contains('expanded')).toBe(true);

    expect(
      card.querySelector('button[aria-label="Play A song"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
    card.querySelector<HTMLButtonElement>('button[aria-label="Play A song"]')?.click();
    refresh();
    expect(player.querySelector('iframe')).toBeNull();
  });

  it('closes, and opens the video on YouTube', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const { card, player, refresh } = await setup();
    card.querySelector<HTMLButtonElement>('.yt-open')?.click();
    expect(open).toHaveBeenCalledWith(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s',
      '_blank',
      'noopener',
    );
    TestBed.inject(QuickPlay).play({ id: 'dQw4w9WgXcQ', start: 0 });
    refresh();
    expect(player.querySelector('.mini-title')?.textContent).toBe('YouTube video dQw4w9WgXcQ');
    player.querySelector<HTMLButtonElement>('button[aria-label="Open on YouTube"]')?.click();
    expect(open).toHaveBeenLastCalledWith(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      '_blank',
      'noopener',
    );
    player.querySelector<HTMLButtonElement>('button[aria-label="Close player"]')?.click();
    refresh();
    expect(player.querySelector('.mini-player')).toBeNull();
  });

  it('says so when the server address cannot host the player', async () => {
    const { player, refresh } = await setup('tauri://localhost');
    TestBed.inject(QuickPlay).play({ id: 'dQw4w9WgXcQ', start: 0 });
    refresh();
    expect(player.querySelector('iframe')).toBeNull();
    expect(player.querySelector('.mini-missing')).not.toBeNull();
  });
});
