import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioPlayer } from './audio-player.component';

type Setup = {
  readonly fixture: ComponentFixture<AudioPlayer>;
  readonly host: HTMLElement;
  readonly audio: HTMLAudioElement;
  readonly downloads: number[];
};

function render(name = 'briefing-2026-12-09.mp3', src: string | null = 'blob:sound'): Setup {
  const fixture = TestBed.createComponent(AudioPlayer);
  const downloads: number[] = [];
  fixture.componentRef.setInput('src', src);
  fixture.componentRef.setInput('name', name);
  fixture.componentRef.setInput('size', '1.2 MB');
  fixture.componentRef.setInput('download', () => downloads.push(1));
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const audio = host.querySelector('audio') as HTMLAudioElement;
  return { fixture, host, audio, downloads };
}

function fakeMedia(audio: HTMLAudioElement, duration = 90): void {
  let paused = true;
  Object.defineProperty(audio, 'paused', { get: () => paused, configurable: true });
  Object.defineProperty(audio, 'duration', { get: () => duration, configurable: true });
  let time = 0;
  Object.defineProperty(audio, 'currentTime', {
    get: () => time,
    set: (value: number) => {
      time = value;
    },
    configurable: true,
  });
  audio.play = vi.fn(() => {
    paused = false;
    audio.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  audio.pause = vi.fn(() => {
    if (!paused) {
      paused = true;
      audio.dispatchEvent(new Event('pause'));
    }
  });
  audio.dispatchEvent(new Event('loadedmetadata'));
}

const button = (host: HTMLElement, label: string): HTMLButtonElement | null =>
  host.querySelector(`button[aria-label="${label}"]`);

afterEach(() => TestBed.resetTestingModule());

describe('AudioPlayer', () => {
  it('plays, pauses, and shows the time played and the length', () => {
    const { fixture, host, audio } = render();
    fakeMedia(audio);
    fixture.detectChanges();
    expect(host.querySelector('.name')?.textContent?.trim()).toBe('briefing-2026-12-09.mp3');
    expect(host.querySelector('.time')?.textContent?.trim()).toBe('0:00 / 1:30');
    expect(audio.getAttribute('src')).toBe('blob:sound');

    button(host, 'Play briefing-2026-12-09.mp3')?.click();
    fixture.detectChanges();
    expect(audio.play).toHaveBeenCalled();
    const pause = button(host, 'Pause briefing-2026-12-09.mp3');
    expect(pause?.getAttribute('aria-pressed')).toBe('true');

    audio.currentTime = 7;
    audio.dispatchEvent(new Event('timeupdate'));
    fixture.detectChanges();
    expect(host.querySelector('.time')?.textContent?.trim()).toBe('0:07 / 1:30');
    const slider = host.querySelector('[role="slider"]');
    expect(slider?.getAttribute('aria-valuetext')).toBe('0:07 of 1:30');
    expect(slider?.getAttribute('aria-valuemax')).toBe('90');

    pause?.click();
    fixture.detectChanges();
    expect(button(host, 'Play briefing-2026-12-09.mp3')).not.toBeNull();
  });

  it('steps the speed and downloads the file', () => {
    const { fixture, host, audio, downloads } = render();
    fakeMedia(audio);
    fixture.detectChanges();
    button(host, 'Speed 1×, change')?.click();
    fixture.detectChanges();
    expect(audio.playbackRate).toBe(1.25);
    for (const label of ['Speed 1.25×, change', 'Speed 1.5×, change', 'Speed 2×, change']) {
      button(host, label)?.click();
      fixture.detectChanges();
    }
    expect(audio.playbackRate).toBe(1);
    button(host, 'Download briefing-2026-12-09.mp3')?.click();
    expect(downloads).toEqual([1]);
  });

  it('plays with Space and moves 5 s with the arrows, inside the sound', () => {
    const { fixture, host, audio } = render();
    fakeMedia(audio);
    fixture.detectChanges();
    const slider = host.querySelector('[role="slider"]') as HTMLElement;
    const press = (key: string): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      slider.dispatchEvent(event);
      fixture.detectChanges();
      return event;
    };
    expect(press(' ').defaultPrevented).toBe(true);
    expect(audio.play).toHaveBeenCalled();
    press('ArrowRight');
    press('ArrowRight');
    expect(audio.currentTime).toBe(10);
    press('ArrowLeft');
    expect(audio.currentTime).toBe(5);
    press('ArrowLeft');
    press('ArrowLeft');
    expect(audio.currentTime).toBe(0);
    press('End');
    expect(audio.currentTime).toBe(90);
    press('Home');
    expect(audio.currentTime).toBe(0);
    press(' ');
    expect(audio.pause).toHaveBeenCalled();
  });

  it('seeks to the place clicked on the bar', () => {
    const { fixture, host, audio } = render();
    fakeMedia(audio);
    fixture.detectChanges();
    const bar = host.querySelector('.bar') as HTMLElement;
    bar.getBoundingClientRect = () => ({ left: 100, width: 200 }) as DOMRect;
    bar.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 150, button: 0, pointerId: 1, bubbles: true }),
    );
    bar.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
    fixture.detectChanges();
    expect(audio.currentTime).toBe(22.5);
    expect(host.querySelector('.time')?.textContent?.trim()).toBe('0:22 / 1:30');
  });

  it('plays one sound at a time', () => {
    const first = render('one.mp3');
    const second = render('two.mp3');
    fakeMedia(first.audio);
    fakeMedia(second.audio);
    button(first.host, 'Play one.mp3')?.click();
    button(second.host, 'Play two.mp3')?.click();
    first.fixture.detectChanges();
    second.fixture.detectChanges();
    expect(first.audio.pause).toHaveBeenCalled();
    expect(button(first.host, 'Play one.mp3')).not.toBeNull();
    expect(button(second.host, 'Pause two.mp3')).not.toBeNull();
  });

  it('waits for the bytes, and says so when the sound cannot play', () => {
    const { fixture, host, audio } = render('memo.ogg', null);
    expect(button(host, 'Play memo.ogg')?.disabled).toBe(true);
    expect(audio.hasAttribute('src')).toBe(false);
    fixture.componentRef.setInput('src', 'blob:memo');
    fixture.detectChanges();
    expect(button(host, 'Play memo.ogg')?.disabled).toBe(false);
    audio.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(host.querySelector('.time')?.textContent?.trim()).toBe('Cannot play here');
    expect(button(host, 'Play memo.ogg')?.disabled).toBe(true);
    expect(button(host, 'Download memo.ogg')?.disabled).toBe(false);
  });
});
