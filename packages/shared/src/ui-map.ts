import { display, resolve, uiListMax, type UiScope, type UiValue } from './ui-expression.js';

export const mapTileServer = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© OpenStreetMap contributors',
  maxZoom: 19,
} as const;

export const uiMapMarkerMax = 200;
export const uiMapLegendMax = 12;
export const uiMapZoomMin = 1;
export const uiMapZoomMax = mapTileServer.maxZoom;
export const uiMapDefaultZoom = 13;
export const uiMapFitMaxZoom = 15;
const labelMax = 120;
const detailMax = 1000;
export const uiMapUrlMax = 2048;
export const uiMapLinkLabel = 'Open listing ↗';

export const uiMapPalette = [
  '#2563eb',
  '#d97706',
  '#059669',
  '#dc2626',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#65a30d',
] as const;
export const uiMapDefaultColor = '#64748b';

const namedColors: Readonly<Record<string, string>> = {
  blue: '#2563eb',
  orange: '#d97706',
  green: '#059669',
  red: '#dc2626',
  purple: '#7c3aed',
  violet: '#7c3aed',
  teal: '#0891b2',
  pink: '#db2777',
  lime: '#65a30d',
  gold: '#ca8a04',
  yellow: '#ca8a04',
  brown: '#92400e',
  gray: '#64748b',
  grey: '#64748b',
  black: '#1f2937',
};

export type UiMapMarker = {
  readonly lat: number;
  readonly lng: number;
  readonly label: string;
  readonly group: string | null;
  readonly detail: string | null;
  readonly url: string | null;
  readonly color: string;
};

export type UiMapLegendEntry = {
  readonly group: string;
  readonly label: string;
  readonly color: string;
};

export type UiMapView =
  | { readonly kind: 'fixed'; readonly center: readonly [number, number]; readonly zoom: number }
  | {
      readonly kind: 'fit';
      readonly bounds: readonly [readonly [number, number], readonly [number, number]];
      readonly maxZoom: number;
    };

export type UiMapData = {
  readonly markers: readonly UiMapMarker[];
  readonly legend: readonly UiMapLegendEntry[];
  readonly view: UiMapView | null;
};

function isRecord(value: UiValue | undefined): value is Record<string, UiValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isLatitude(value: UiValue | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
}

export function isLongitude(value: UiValue | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
}

function maybeCoordinate(value: UiValue | undefined, valid: (v: UiValue | undefined) => boolean) {
  return valid(value) || (typeof value === 'string' && value.includes('{'));
}

export function mapMarkerUrl(value: UiValue | undefined): string | null {
  if (typeof value !== 'string' || value.length > uiMapUrlMax) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.href.length <= uiMapUrlMax ? url.href : null;
  } catch {
    return null;
  }
}

function withSafeUrl(item: Record<string, UiValue>): Record<string, UiValue> {
  if (item['url'] === undefined || mapMarkerUrl(item['url']) !== null) {
    return item;
  }
  const { url: _refused, ...rest } = item;
  return rest;
}

export function literalMapMarkers(value: UiValue): UiValue {
  if (!Array.isArray(value)) {
    return value;
  }
  return value
    .filter(
      (item): item is Record<string, UiValue> =>
        isRecord(item) &&
        maybeCoordinate(item['lat'], isLatitude) &&
        maybeCoordinate(item['lng'], isLongitude),
    )
    .slice(0, uiMapMarkerMax)
    .map(withSafeUrl);
}

function trimmed(value: UiValue | undefined, max: number): string {
  return display(value ?? null)
    .trim()
    .slice(0, max);
}

export function mapColor(value: UiValue | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const color = value.trim().toLowerCase();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(color)) {
    return color;
  }
  return namedColors[color] ?? null;
}

export function readMapLegend(items: readonly UiValue[]): UiMapLegendEntry[] {
  const legend: UiMapLegendEntry[] = [];
  for (const item of items) {
    if (!isRecord(item)) {
      continue;
    }
    const group = trimmed(item['group'], labelMax);
    if (group.length === 0 || legend.some((entry) => entry.group === group)) {
      continue;
    }
    const label = trimmed(item['label'], labelMax);
    legend.push({
      group,
      label: label.length > 0 ? label : group,
      color: mapColor(item['color']) ?? uiMapPalette[legend.length % uiMapPalette.length]!,
    });
    if (legend.length === uiMapLegendMax) {
      break;
    }
  }
  return legend;
}

export function readMapMarkers(
  items: readonly UiValue[],
  legend: readonly UiMapLegendEntry[],
): UiMapMarker[] {
  const extra = new Map<string, string>();
  const colorOf = (group: string | null): string => {
    if (group === null) {
      return uiMapDefaultColor;
    }
    const listed = legend.find((entry) => entry.group === group);
    if (listed !== undefined) {
      return listed.color;
    }
    let color = extra.get(group);
    if (color === undefined) {
      color = uiMapPalette[(legend.length + extra.size) % uiMapPalette.length]!;
      extra.set(group, color);
    }
    return color;
  };
  const markers: UiMapMarker[] = [];
  for (const item of items) {
    if (markers.length === uiMapMarkerMax) {
      break;
    }
    if (!isRecord(item)) {
      continue;
    }
    const lat = item['lat'];
    const lng = item['lng'];
    if (!isLatitude(lat) || !isLongitude(lng)) {
      continue;
    }
    const groupText = trimmed(item['group'], labelMax);
    const group = groupText.length > 0 ? groupText : null;
    const detail = trimmed(item['detail'], detailMax);
    markers.push({
      lat,
      lng,
      label: trimmed(item['label'], labelMax),
      group,
      detail: detail.length > 0 ? detail : null,
      url: mapMarkerUrl(item['url']),
      color: colorOf(group),
    });
  }
  return markers;
}

function readCenter(value: UiValue | undefined): [number, number] | null {
  const [lat, lng] = Array.isArray(value)
    ? [value[0], value[1]]
    : isRecord(value)
      ? [value['lat'], value['lng']]
      : [undefined, undefined];
  return isLatitude(lat) && isLongitude(lng) ? [lat, lng] : null;
}

function readZoom(value: UiValue | undefined): number | null {
  const zoom = typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(zoom)
    ? Math.max(uiMapZoomMin, Math.min(uiMapZoomMax, Math.round(zoom)))
    : null;
}

export function mapView(
  markers: readonly UiMapMarker[],
  center: UiValue | undefined,
  zoom: UiValue | undefined,
): UiMapView | null {
  const at = readCenter(center);
  const level = readZoom(zoom);
  if (at !== null) {
    return { kind: 'fixed', center: at, zoom: level ?? uiMapDefaultZoom };
  }
  if (markers.length === 0) {
    return null;
  }
  const lats = markers.map((marker) => marker.lat);
  const lngs = markers.map((marker) => marker.lng);
  return {
    kind: 'fit',
    bounds: [
      [Math.min(...lats), Math.min(...lngs)],
      [Math.max(...lats), Math.max(...lngs)],
    ],
    maxZoom: level ?? uiMapFitMaxZoom,
  };
}

function filled(value: UiValue, scope: UiScope, depth: number): UiValue {
  if (typeof value === 'string') {
    return resolve(value, scope);
  }
  if (depth === 0 || value === null || typeof value !== 'object') {
    return value;
  }
  return Array.isArray(value)
    ? value.map((item) => filled(item, scope, depth - 1))
    : Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, filled(item, scope, depth - 1)]),
      );
}

function listOf(value: UiValue | undefined, scope: UiScope): UiValue[] {
  const list = Array.isArray(value)
    ? value.slice(0, uiListMax).map((item) => filled(item, scope, 2))
    : resolve(value, scope);
  return Array.isArray(list) ? list.slice(0, uiListMax) : [];
}

export function uiMapData(props: Readonly<Record<string, UiValue>>, scope: UiScope): UiMapData {
  const legend = readMapLegend(listOf(props['legend'], scope));
  const markers = readMapMarkers(listOf(props['markers'], scope), legend);
  const center = props['center'];
  const zoom = props['zoom'];
  return {
    markers,
    legend,
    view: mapView(markers, filled(center ?? null, scope, 1), resolve(zoom, scope)),
  };
}

export function mapMarkerLine(marker: UiMapMarker, legend: readonly UiMapLegendEntry[]): string {
  const group =
    marker.group === null
      ? ''
      : ` (${legend.find((entry) => entry.group === marker.group)?.label ?? marker.group})`;
  const name = marker.label.length > 0 ? marker.label : `${marker.lat}, ${marker.lng}`;
  return `${name}${group}${marker.detail === null ? '' : `: ${marker.detail}`}`;
}
