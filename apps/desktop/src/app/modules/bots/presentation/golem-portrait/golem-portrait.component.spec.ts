import { TestBed } from '@angular/core/testing';
import { mascotAppearance, type BotAppearance } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { PlaceStage } from '@/modules/bots/core/rules/places';
import { GolemPortrait } from './golem-portrait.component';
import { PortraitStudio } from './portrait-studio';

const drawn = 'data:image/webp;base64,AAAA';
const green: BotAppearance = { ...mascotAppearance('coder', null), eyes: '#5ee0c8' };

describe('GolemPortrait', () => {
  function show(beside: boolean, inputs: Record<string, unknown> = {}) {
    TestBed.configureTestingModule({ providers: beside ? [PlaceStage] : [] });
    const fixture = TestBed.createComponent(GolemPortrait);
    fixture.componentRef.setInput('botId', 'coder');
    fixture.componentRef.setInput('appearance', green);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return { fixture, host: fixture.nativeElement as HTMLElement };
  }

  it('stays the flat golem in the workshop, and asks for no picture', async () => {
    const { host } = show(false);
    expect(host.querySelector('fauve-bot-avatar')).not.toBeNull();
    const studio = TestBed.inject(PortraitStudio);
    await expect.poll(() => studio.ready()).toBe(true);
    expect(studio.sitter()).toBeNull();
  });

  it('is a pebble beside the companion until the stage has drawn it', async () => {
    const { fixture, host } = show(true);
    expect(host.querySelector('.pebble')).not.toBeNull();
    const studio = TestBed.inject(PortraitStudio);
    const look = mascotAppearance('coder', green);
    await expect.poll(() => studio.sitter()).toEqual(look);
    studio.hang(look, drawn);
    fixture.detectChanges();
    expect(host.querySelector('img')?.getAttribute('src')).toBe(drawn);
    expect(studio.sitter()).toBeNull();
  });

  it('is of stone outside of the pages only when a stage can draw it, or has', () => {
    const { fixture, host } = show(false, { stone: true, busy: true });
    expect(host.querySelector('fauve-bot-avatar')).not.toBeNull();
    expect(host.classList).not.toContain('busy');
    TestBed.inject(HomeViewState).onStage.set({ botId: 'moss', place: null });
    fixture.detectChanges();
    expect(host.querySelector('.pebble')).not.toBeNull();
    expect(host.classList).toContain('busy');
    TestBed.inject(PortraitStudio).hang(mascotAppearance('coder', green), drawn);
    TestBed.inject(HomeViewState).onStage.set(null);
    fixture.detectChanges();
    expect(host.querySelector('img')).not.toBeNull();
  });

  it('is the flat golem beside a stage that cannot draw it', () => {
    const { fixture, host } = show(true);
    TestBed.inject(PortraitStudio).hang(mascotAppearance('coder', green), null);
    fixture.detectChanges();
    expect(host.querySelector('.pebble')).toBeNull();
    expect(host.querySelector('fauve-bot-avatar')).not.toBeNull();
  });
});

describe('PortraitStudio', () => {
  it('has each look drawn once, one at a time, and gives up on what cannot be drawn', async () => {
    const studio = TestBed.inject(PortraitStudio);
    const coder = mascotAppearance('coder', null);
    const scout = mascotAppearance('scout', null);
    studio.ask(coder);
    studio.ask({ ...coder });
    studio.ask(scout);
    await expect.poll(() => studio.sitter()).toEqual(coder);
    studio.hang(coder, null);
    expect(studio.sitter()).toEqual(scout);
    studio.hang(scout, 'javascript:alert(1)');
    expect(studio.picture(scout)).toBeNull();
    studio.ask(coder);
    studio.ask(scout);
    expect(studio.sitter()).toBeNull();
  });
});
