import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { Place } from '@fauve/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlaceRoute } from '@/modules/bots/application/services/place-route';

const board: Place = { kind: 'boards', id: 'web' };

describe('PlaceRoute', () => {
  let places: PlaceRoute;
  let router: Router;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', children: [] }])],
    });
    router = TestBed.inject(Router);
    places = TestBed.inject(PlaceRoute);
    await router.navigateByUrl('/');
  });

  it('follows the address', async () => {
    expect(places.place()).toBeNull();
    await router.navigateByUrl('/channels/pay?message=1');
    const first = places.place();
    expect(first).toEqual({ kind: 'channels', id: 'pay' });
    await router.navigateByUrl('/channels/pay?message=2');
    expect(places.place()).toBe(first);
    places.go(null);
    await expect.poll(() => router.url).toBe('/');
    expect(places.place()).toBeNull();
  });

  it('opens what the golem shows, at home and in another place', async () => {
    const shown: Place[] = [];
    places.shown.subscribe((place) => shown.push(place));
    places.show(board);
    await expect.poll(() => router.url).toBe('/boards/web');
    places.show({ kind: 'plugins', id: 'books' });
    await expect.poll(() => router.url).toBe('/plugins?plugin=books');
    expect(shown).toHaveLength(2);
  });

  it('never takes the owner out of the settings', async () => {
    await router.navigateByUrl('/settings?section=members');
    const shown: Place[] = [];
    places.shown.subscribe((place) => shown.push(place));
    places.show(board);
    await new Promise((done) => setTimeout(done));
    expect(router.url).toBe('/settings?section=members');
    expect(shown).toEqual([]);
  });
});
