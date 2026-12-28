import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it } from 'vitest';
import { Preferences } from './preferences';

afterEach(() => {
  TestBed.resetTestingModule();
  localStorage.clear();
});

it('asks again when a saved gateway points to another URL or the connection changes', () => {
  const prefs = TestBed.inject(Preferences);
  const original = 'https://one.example';
  prefs.allowLiveChannels('server', original);
  expect(prefs.allowsLiveChannels('server', original)).toBe(true);
  expect(prefs.allowsLiveChannels('server', 'https://two.example')).toBe(false);
  expect(prefs.allowsLiveChannels('another', original)).toBe(false);
});
