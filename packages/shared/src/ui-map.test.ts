import { describe, expect, it } from 'vitest';
import {
  literalMapMarkers,
  mapColor,
  mapMarkerLine,
  mapMarkerUrl,
  mapTileServer,
  mapView,
  readMapLegend,
  readMapMarkers,
  uiMapData,
  uiMapDefaultColor,
  uiMapDefaultZoom,
  uiMapFitMaxZoom,
  uiMapMarkerMax,
  uiMapPalette,
  uiMapUrlMax,
} from './ui-map.js';
import { parseUiSpec, uiSpecMaps } from './ui-spec.js';
import type { UiValue } from './ui-expression.js';

const shop = (lat: UiValue, lng: UiValue, extra: Record<string, UiValue> = {}) => ({
  lat,
  lng,
  label: 'Shop',
  ...extra,
});

describe('map markers', () => {
  it('drops markers whose lat or lng is missing, not a finite number, or out of range', () => {
    const markers = readMapMarkers(
      [
        shop(50.45, 3.43, { label: 'Kept' }),
        shop('50.4', 3.4),
        shop(50.4, null),
        shop(Number.NaN as unknown as UiValue, 3.4),
        shop(Number.POSITIVE_INFINITY as unknown as UiValue, 3.4),
        shop(90.01, 3.4),
        shop(-90.5, 3.4),
        shop(50.4, 180.5),
        shop(50.4, -181),
        { label: 'No coordinates' },
        'a string',
        null,
        shop(-90, -180, { label: 'Corner' }),
        shop(90, 180, { label: 'Other corner' }),
      ],
      [],
    );
    expect(markers.map((marker) => marker.label)).toEqual(['Kept', 'Corner', 'Other corner']);
  });

  it(`keeps at most ${uiMapMarkerMax} markers, counting only valid ones`, () => {
    const items = [shop('bad', 0), ...Array.from({ length: 250 }, (_, at) => shop(0, at / 10))];
    const markers = readMapMarkers(items, []);
    expect(markers).toHaveLength(uiMapMarkerMax);
    expect(markers[0]?.lng).toBe(0);
    expect(markers.at(-1)?.lng).toBe(19.9);
  });

  it('caps a written-out list at parse time and drops out-of-range literals there', () => {
    const block = JSON.stringify({
      type: 'map',
      markers: [shop(100, 0), shop('{here}', 2), ...Array.from({ length: 300 }, () => shop(1, 2))],
    });
    const markers = parseUiSpec(block)?.nodes[0]?.props['markers'];
    expect(Array.isArray(markers) && markers.length).toBe(uiMapMarkerMax);
    expect(Array.isArray(markers) && markers[0]).toEqual(shop('{here}', 2));
    expect(literalMapMarkers('{places}')).toBe('{places}');
  });

  it('trims label and detail, and keeps a missing detail as null', () => {
    const [marker] = readMapMarkers(
      [shop(1, 2, { label: '  Cave  ', detail: '', group: '  ' })],
      [],
    );
    expect(marker).toMatchObject({ label: 'Cave', detail: null, group: null });
  });
});

describe('map legend and colors', () => {
  const legend = readMapLegend([
    { group: 'gm', label: 'Gault&Millau pick', color: '#c0392b' },
    { group: 'nature', label: 'Natural wine', color: 'green' },
    { group: 'other', label: 'Other', color: 'url(javascript:alert(1))' },
    { group: 'gm', label: 'Duplicate', color: '#000' },
    { label: 'No group' },
  ]);

  it('reads each group once, with a hex or named color, else a palette color', () => {
    expect(legend).toEqual([
      { group: 'gm', label: 'Gault&Millau pick', color: '#c0392b' },
      { group: 'nature', label: 'Natural wine', color: '#059669' },
      { group: 'other', label: 'Other', color: uiMapPalette[2] },
    ]);
    expect(mapColor('red; background: url(x)')).toBeNull();
    expect(mapColor('#ABC')).toBe('#abc');
  });

  it("colors a marker by its group's legend entry", () => {
    const markers = readMapMarkers(
      [
        shop(1, 1, { group: 'gm' }),
        shop(1, 1, { group: 'nature' }),
        shop(1, 1, { group: 'other' }),
        shop(1, 1, { group: 'unlisted' }),
        shop(1, 1, { group: 'unlisted' }),
        shop(1, 1, { group: 'another' }),
        shop(1, 1),
      ],
      legend,
    );
    expect(markers.map((marker) => marker.color)).toEqual([
      '#c0392b',
      '#059669',
      uiMapPalette[2],
      uiMapPalette[3],
      uiMapPalette[3],
      uiMapPalette[4],
      uiMapDefaultColor,
    ]);
  });

  it('writes a marker as a plain line with its legend label', () => {
    const [marker] = readMapMarkers([shop(1, 2, { group: 'gm', detail: 'Open Sunday' })], legend);
    expect(mapMarkerLine(marker!, legend)).toBe('Shop (Gault&Millau pick): Open Sunday');
  });
});

describe('map view', () => {
  const markers = readMapMarkers([shop(50.45, 3.43), shop(50.48, 3.21), shop(50.52, 3.39)], []);

  it('fits the bounds of every marker when there is no center or zoom', () => {
    expect(mapView(markers, undefined, undefined)).toEqual({
      kind: 'fit',
      bounds: [
        [50.45, 3.21],
        [50.52, 3.43],
      ],
      maxZoom: uiMapFitMaxZoom,
    });
  });

  it('uses a given center and zoom, clamping the zoom', () => {
    expect(mapView(markers, [50.5, 3.3], 11)).toEqual({
      kind: 'fixed',
      center: [50.5, 3.3],
      zoom: 11,
    });
    expect(mapView(markers, { lat: 50.5, lng: 3.3 }, 40)).toMatchObject({ zoom: 19 });
    expect(mapView([], [50.5, 3.3], undefined)).toMatchObject({ zoom: uiMapDefaultZoom });
  });

  it('ignores an invalid center and fits instead; with nothing to place there is no view', () => {
    expect(mapView(markers, [120, 3], 9)).toMatchObject({ kind: 'fit', maxZoom: 9 });
    expect(mapView([], undefined, 5)).toBeNull();
  });
});

describe('a map node', () => {
  it('ignores unknown props and reads markers from an expression against the state', () => {
    const spec = parseUiSpec(
      JSON.stringify({
        state: {
          places: [shop(50.45, 3.43, { group: 'gm' }), shop(200, 3.43)],
        },
        ui: [
          {
            type: 'map',
            markers: '{places}',
            legend: [{ group: 'gm', label: 'Pick', color: 'red' }],
            script: 'L.map(...)',
            tiles: 'https://evil.example/{z}/{x}/{y}.png',
            height: 900,
          },
        ],
      }),
    );
    const node = spec?.nodes[0];
    expect(Object.keys(node?.props ?? {}).sort()).toEqual(['legend', 'markers']);
    const [data] = uiSpecMaps(spec!);
    expect(data?.markers).toHaveLength(1);
    expect(data?.markers[0]?.color).toBe('#dc2626');
    expect(data?.view?.kind).toBe('fit');
  });

  it('fills expressions inside written-out markers', () => {
    const data = uiMapData(
      { markers: [{ lat: '{lat}', lng: 3.4, label: '{name}' }], center: '{here}', zoom: '{z}' },
      { lat: 50.4, name: 'Cave', here: [50, 3], z: 10 },
    );
    expect(data.markers[0]).toMatchObject({ lat: 50.4, label: 'Cave' });
    expect(data.view).toEqual({ kind: 'fixed', center: [50, 3], zoom: 10 });
  });

  it('names OpenStreetMap as the tile server, with its attribution', () => {
    expect(new URL(mapTileServer.url.replace(/[{}]/g, '')).host).toBe('tile.openstreetmap.org');
    expect(mapTileServer.attribution).toBe('© OpenStreetMap contributors');
  });
});

describe('a marker link', () => {
  const site = 'https://www.cave-du-moulin.fr/';
  const search = 'https://www.google.com/maps/search/?api=1&query=Cave%20du%20Moulin%20Orchies';
  const refused: readonly [string, UiValue][] = [
    ['http', 'http://www.cave-du-moulin.fr/'],
    ['javascript', 'javascript:alert(1)'],
    ['javascript, mixed case and padded', ' JavaScript:alert(1)'],
    ['data', 'data:text/html,<script>alert(1)</script>'],
    ['relative', '/listing/12'],
    ['protocol-relative', '//evil.example/x'],
    ['unparsable', 'https://'],
    ['not a string', 42],
    ['over-long', `https://a.example/${'x'.repeat(uiMapUrlMax)}`],
  ];

  it('keeps an absolute https address', () => {
    expect(mapMarkerUrl(site)).toBe(site);
    expect(mapMarkerUrl(search)).toBe(search);
    const longest = `https://a.example/${'x'.repeat(uiMapUrlMax - 'https://a.example/'.length)}`;
    expect(longest).toHaveLength(uiMapUrlMax);
    expect(mapMarkerUrl(longest)).toBe(longest);
  });

  it.each(refused)('refuses a %s address', (_kind, url) => {
    expect(mapMarkerUrl(url)).toBeNull();
  });

  it('drops a refused url at parse time and keeps the marker', () => {
    const spec = parseUiSpec(
      JSON.stringify({
        ui: [
          {
            type: 'map',
            markers: [
              shop(50.45, 3.43, { label: 'Good', url: site }),
              ...refused.map(([kind, url]) => shop(50.45, 3.43, { label: kind, url })),
            ],
          },
        ],
      }),
    );
    const markers = spec?.nodes[0]?.props['markers'];
    expect(Array.isArray(markers) && markers).toHaveLength(refused.length + 1);
    const items = (markers as Record<string, UiValue>[]).map((item) => [
      item['label'],
      item['url'],
    ]);
    expect(items[0]).toEqual(['Good', site]);
    for (const [label, url] of items.slice(1)) {
      expect({ label, url }).toEqual({ label, url: undefined });
    }
  });

  it('checks a url an expression produces when the map is read', () => {
    const [map] = uiSpecMaps(
      parseUiSpec(
        JSON.stringify({
          state: {
            places: [
              shop(50.45, 3.43, { label: 'Good', url: site }),
              shop(50.47, 3.24, { label: 'Bad', url: 'javascript:alert(1)' }),
              shop(50.48, 3.25, { label: 'None' }),
            ],
          },
          ui: [{ type: 'map', markers: '{places}' }],
        }),
      )!,
    );
    expect(map?.markers.map((marker) => [marker.label, marker.url])).toEqual([
      ['Good', site],
      ['Bad', null],
      ['None', null],
    ]);
  });

  it('keeps a url an expression fills inside a written-out marker only when it is https', () => {
    const data = uiMapData(
      { markers: [shop(50.45, 3.43, { url: '{link}' })] },
      { link: 'data:text/html,hi' },
    );
    expect(data.markers[0]?.url).toBeNull();
  });
});
