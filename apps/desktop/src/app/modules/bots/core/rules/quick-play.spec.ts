import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { InterfaceStates, QuickPlay, startLabel, watchUrl, youtubeEmbedUrl } from './quick-play';
import { appRunnerUrl, appTheme, clampAppHeight } from './app-runner';
import { themeById } from '@/core/themes';

describe('youtubeEmbedUrl', () => {
  it("points at the gateway's own player page", () => {
    expect(youtubeEmbedUrl('http://127.0.0.1:4937', { id: 'dQw4w9WgXcQ', start: 0 })).toBe(
      'http://127.0.0.1:4937/embed/youtube/dQw4w9WgXcQ',
    );
    expect(
      youtubeEmbedUrl('https://mini.tail.ts.net/fauve/', { id: 'dQw4w9WgXcQ', start: 90 }),
    ).toBe('https://mini.tail.ts.net/fauve/embed/youtube/dQw4w9WgXcQ?start=90');
  });

  it('refuses an address that is not http or https', () => {
    expect(youtubeEmbedUrl('tauri://localhost', { id: 'dQw4w9WgXcQ', start: 0 })).toBe(null);
    expect(youtubeEmbedUrl('', { id: 'dQw4w9WgXcQ', start: 0 })).toBe(null);
  });
});

describe('the YouTube helpers', () => {
  it('builds the watch link and the start label', () => {
    expect(watchUrl({ id: 'dQw4w9WgXcQ', start: 0 })).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(watchUrl({ id: 'dQw4w9WgXcQ', start: 61 })).toContain('&t=61s');
    expect(startLabel(90)).toBe('1:30');
    expect(startLabel(3723)).toBe('1:02:03');
  });
});

describe('QuickPlay', () => {
  it('plays one video at a time and stops', () => {
    const player = TestBed.inject(QuickPlay);
    expect(player.playLink('https://example.com')).toBe(false);
    expect(player.playLink('https://youtu.be/aaaaaaaaaaa', 'Song')).toBe(true);
    expect(player.current()).toEqual({ id: 'aaaaaaaaaaa', start: 0, title: 'Song' });
    player.play({ id: 'bbbbbbbbbbb', start: 3 });
    expect(player.isPlaying('aaaaaaaaaaa')).toBe(false);
    expect(player.isPlaying('bbbbbbbbbbb')).toBe(true);
    player.toggleExpanded();
    expect(player.expanded()).toBe(true);
    player.stop();
    expect(player.current()).toBe(null);
    expect(player.expanded()).toBe(false);
  });
});

describe('InterfaceStates', () => {
  it('keeps the newest 200 interfaces', () => {
    const states = TestBed.inject(InterfaceStates);
    for (let index = 0; index < 205; index += 1) {
      states.set(`m${index}`, { n: index });
    }
    states.set('m10', { n: -1 });
    expect(states.get('m0')).toBeUndefined();
    expect(states.get('m10')).toEqual({ n: -1 });
    expect(states.get('m204')).toEqual({ n: 204 });
  });
});

describe('the app runner helpers', () => {
  it('points at the runner page, clamps the height, and maps the theme', () => {
    expect(appRunnerUrl('http://127.0.0.1:4937/')).toBe('http://127.0.0.1:4937/embed/app');
    expect(appRunnerUrl('ftp://x')).toBe(null);
    expect(appRunnerUrl('::')).toBe(null);
    expect(clampAppHeight(50)).toBe(120);
    expect(clampAppHeight(5000)).toBe(900);
    expect(clampAppHeight(400.2)).toBe(401);
    expect(clampAppHeight('tall')).toBe(120);
    const colors = themeById('fauve').colors;
    expect(appTheme(colors)['--fauve-accent']).toBe(colors.accent);
  });
});
