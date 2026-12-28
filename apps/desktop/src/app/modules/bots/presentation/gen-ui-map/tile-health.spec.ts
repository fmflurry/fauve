import { describe, expect, it } from 'vitest';
import { TileHealth } from './tile-health';

describe('TileHealth', () => {
  it('has not failed before any tile answers', () => {
    expect(new TileHealth().failed).toBe(false);
  });

  it('has not failed when one tile fails and the others load', () => {
    const tiles = new TileHealth();
    tiles.tileFailed();
    tiles.tileLoaded();
    tiles.tileLoaded();
    expect(tiles.failed).toBe(false);
  });

  it('has not failed when a later tile fails after one loaded', () => {
    const tiles = new TileHealth();
    tiles.tileLoaded();
    tiles.tileFailed();
    tiles.tileFailed();
    expect(tiles.failed).toBe(false);
  });

  it('has failed when every tile failed and none loaded', () => {
    const tiles = new TileHealth();
    tiles.tileFailed();
    tiles.tileFailed();
    expect(tiles.failed).toBe(true);
  });

  it('recovers once a tile loads after a batch that all failed', () => {
    const tiles = new TileHealth();
    tiles.tileFailed();
    expect(tiles.failed).toBe(true);
    tiles.tileLoaded();
    expect(tiles.failed).toBe(false);
  });
});
