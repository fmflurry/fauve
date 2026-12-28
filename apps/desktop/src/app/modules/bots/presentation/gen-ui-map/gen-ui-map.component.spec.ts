import { ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { mapTileServer, parseUiSpec, uiMapData, type UiMapData, type UiValue } from '@fauve/shared';
import type { Map as LeafletMap, Layer } from 'leaflet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import tauriConfig from '../../../../../../src-tauri/tauri.conf.json';
import { GenUi } from '../gen-ui/gen-ui.component';
import { GenUiMap, type MapLinkClick } from './gen-ui-map.component';

const listing = 'https://www.cave-du-moulin.fr/';
const hostile = 'https://evil.example/"><img src=x onerror=alert(1)>';
const linked: UiValue[] = [
  {
    lat: 50.448,
    lng: 3.428,
    label: 'Cave <b>du</b> Moulin',
    detail: '<img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a>',
    url: listing,
  },
  { lat: 50.475, lng: 3.238, label: 'Vins Vivants', url: hostile },
  { lat: 50.46, lng: 3.3, label: 'La Cave Nue', url: 'javascript:alert(1)' },
];

function popups(component: GenUiMap): HTMLElement[] {
  const contents: HTMLElement[] = [];
  leafletMap(component)?.eachLayer((layer: Layer) => {
    const content = layer.getPopup()?.getContent();
    if (content instanceof HTMLElement) {
      contents.push(content);
    }
  });
  return contents;
}

const legend = [
  { group: 'gm', label: 'Gault&Millau pick', color: '#c0392b' },
  { group: 'nature', label: 'Natural wine', color: 'green' },
];
const markers: UiValue[] = [
  { lat: 50.448, lng: 3.428, label: 'Cave du Moulin', group: 'gm', detail: 'Open Sunday' },
  { lat: 50.475, lng: 3.238, label: 'Vins Vivants', group: 'nature' },
  { lat: 500, lng: 3.2, label: 'Nowhere' },
];

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }) {
  for (let round = 0; round < 5; round += 1) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((done) => setTimeout(done, 20));
  }
  fixture.detectChanges();
}

function layOutMapHost(): () => void {
  const measure = (element: HTMLElement, size: number): number =>
    element.classList.contains('map-host') && element.closest('.hidden') === null ? size : 0;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return measure(this, 400);
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return measure(this, 288);
    },
  });
  return () => {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  };
}

function leafletMap(component: GenUiMap): LeafletMap | null {
  return (component as unknown as { map: LeafletMap | null }).map;
}

async function renderMap(data: UiMapData): Promise<HTMLElement> {
  await TestBed.configureTestingModule({ imports: [GenUiMap] }).compileComponents();
  const fixture = TestBed.createComponent(GenUiMap);
  fixture.componentRef.setInput('data', data);
  await settle(fixture);
  return fixture.nativeElement;
}

describe('GenUiMap', () => {
  let restoreLayout: (() => void) | null = null;
  afterEach(() => {
    restoreLayout?.();
    restoreLayout = null;
  });

  it('draws a gen-ui map node with its legend, and never a dropped marker', async () => {
    const parsed = parseUiSpec(JSON.stringify({ ui: [{ type: 'map', markers, legend }] }));
    await TestBed.configureTestingModule({ imports: [GenUi] }).compileComponents();
    const fixture = TestBed.createComponent(GenUi);
    fixture.componentRef.setInput('spec', parsed);
    fixture.componentRef.setInput('stateKey', 'm1:0');
    const host: HTMLElement = fixture.nativeElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelectorAll('.map-places li')).toHaveLength(2);
    });
    expect(host.querySelector('fauve-gen-ui-map')).not.toBeNull();
    expect(host.querySelector('figure')?.getAttribute('aria-label')).toBe('Map with 2 places');
    expect(host.querySelector('.map-legend')?.textContent).toContain('Gault&Millau pick');
    const swatches = [...host.querySelectorAll<HTMLElement>('.swatch')];
    expect(swatches.map((swatch) => swatch.style.background)).toEqual([
      'rgb(192, 57, 43)',
      'rgb(5, 150, 105)',
    ]);
    expect(host.textContent).not.toContain('Nowhere');
    const places = [...host.querySelectorAll('.map-places li')].map((li) => li.textContent);
    expect(places).toEqual([
      'Cave du Moulin (Gault&Millau pick): Open Sunday',
      'Vins Vivants (Natural wine)',
    ]);
  });

  it('shows a plain list of places when there is nothing to place on a map', async () => {
    const host = await renderMap(uiMapData({ markers: [] }, {}));
    expect(host.querySelector('.map-host.hidden')).not.toBeNull();
    expect(host.textContent).toContain('No places to show.');
  });

  it('draws on a sized map when places arrive after a first render with none', async () => {
    restoreLayout = layOutMapHost();
    await TestBed.configureTestingModule({ imports: [GenUiMap] }).compileComponents();
    const fixture = TestBed.createComponent(GenUiMap);
    fixture.componentRef.setInput('data', uiMapData({ markers: '{places}' }, { places: [] }));
    await settle(fixture);
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.map-host.hidden')).not.toBeNull();

    fixture.componentRef.setInput('data', uiMapData({ markers: '{places}' }, { places: markers }));
    await settle(fixture);
    expect(host.querySelector('.map-host.hidden')).toBeNull();
    const map = leafletMap(fixture.componentInstance);
    expect(map?.getSize()).toMatchObject({ x: 400, y: 288 });
    const zoom = map?.getZoom() ?? Number.NaN;
    expect(Number.isFinite(zoom)).toBe(true);
    expect(zoom).toBeGreaterThan(8);
    expect(zoom).toBeLessThanOrEqual(15);
    const tiles = [...host.querySelectorAll<HTMLImageElement>('img.leaflet-tile')];
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) {
      expect(tile.src).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
    }
    expect(host.querySelectorAll('.leaflet-interactive')).toHaveLength(2);
  });

  it('hands the map the same data until the interface state changes', async () => {
    const parsed = parseUiSpec(
      JSON.stringify({
        state: { show: false, places: markers },
        ui: [
          { type: 'toggle', bind: 'show', label: 'Show the places' },
          { type: 'map', markers: '{show ? places : []}' },
        ],
      }),
    );
    await TestBed.configureTestingModule({ imports: [GenUi] }).compileComponents();
    const fixture = TestBed.createComponent(GenUi);
    fixture.componentRef.setInput('spec', parsed);
    fixture.componentRef.setInput('stateKey', 'm2:0');
    await settle(fixture);
    const map = fixture.debugElement.query(By.directive(GenUiMap)).componentInstance as GenUiMap;
    const empty = map.data();
    expect(empty.markers).toEqual([]);
    fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
    fixture.detectChanges();
    expect(map.data()).toBe(empty);

    fixture.nativeElement.querySelector('input[role="switch"]').click();
    await settle(fixture);
    expect(map.data()).not.toBe(empty);
    expect(map.data().markers.map((marker) => marker.label)).toEqual([
      'Cave du Moulin',
      'Vins Vivants',
    ]);
  });

  it('creates no Leaflet map when it is destroyed while Leaflet loads', async () => {
    await TestBed.configureTestingModule({ imports: [GenUiMap] }).compileComponents();
    const fixture = TestBed.createComponent(GenUiMap);
    fixture.componentRef.setInput('data', uiMapData({ markers }, {}));
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const component = fixture.componentInstance;
    fixture.destroy();
    await new Promise((done) => setTimeout(done, 200));
    expect(leafletMap(component)).toBeNull();
    expect(host.querySelector('.leaflet-pane')).toBeNull();
  });

  it('removes its Leaflet map when it is destroyed', async () => {
    await TestBed.configureTestingModule({ imports: [GenUiMap] }).compileComponents();
    const fixture = TestBed.createComponent(GenUiMap);
    fixture.componentRef.setInput('data', uiMapData({ markers }, {}));
    await settle(fixture);
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.leaflet-pane')).not.toBeNull();
    const component = fixture.componentInstance;
    fixture.destroy();
    expect(leafletMap(component)).toBeNull();
    expect(host.querySelector('.leaflet-pane')).toBeNull();
  });

  it('lets the desktop load images from the tile host, and only that new host', () => {
    const csp = tauriConfig.app.security.csp;
    const imgSrc = /img-src ([^;]+)/.exec(csp)?.[1]?.split(' ') ?? [];
    const tileHost = new URL(mapTileServer.url.replace(/[{}]/g, '')).origin;
    expect(imgSrc).toEqual(["'self'", 'blob:', 'data:', tileHost]);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
  });

  it('puts a fixed-label text link to the checked url under a popup detail, and no golem HTML', async () => {
    restoreLayout = layOutMapHost();
    await TestBed.configureTestingModule({ imports: [GenUiMap] }).compileComponents();
    const fixture = TestBed.createComponent(GenUiMap);
    fixture.componentRef.setInput('data', uiMapData({ markers: linked }, {}));
    await settle(fixture);
    const [moulin, vivants, nue] = popups(fixture.componentInstance);

    const link = moulin?.querySelector('a');
    expect(link).toBeInstanceOf(HTMLAnchorElement);
    expect(link?.getAttribute('href')).toBe(listing);
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.childNodes).toHaveLength(1);
    expect(link?.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(link?.textContent).toBe('Open listing ↗');
    expect(moulin?.lastElementChild).toBe(link);
    expect(moulin?.querySelector('p')?.textContent).toContain('<img src=x');
    expect(moulin?.querySelectorAll('*')).toHaveLength(3);

    const hostileLink = vivants?.querySelector('a');
    expect(hostileLink?.getAttribute('href')).toBe(new URL(hostile).href);
    expect(hostileLink?.textContent).toBe('Open listing ↗');
    expect(vivants?.querySelectorAll('*')).toHaveLength(2);

    expect(nue?.querySelector('a')).toBeNull();
    for (const popup of [moulin, vivants, nue]) {
      expect(popup?.querySelector('img, b, script')).toBeNull();
    }
  });

  it('re-checks a url it is handed before making it a link', async () => {
    const data = uiMapData({ markers: linked }, {});
    const tampered: UiMapData = {
      ...data,
      markers: data.markers.map((marker) => ({ ...marker, url: 'javascript:alert(1)' })),
      view: null,
    };
    const host = await renderMap(tampered);
    expect(host.querySelector('.map-places')).not.toBeNull();
    expect(host.querySelector('a')).toBeNull();
  });

  it('shows the same link in the list of places when no map can be drawn', async () => {
    const data = { ...uiMapData({ markers: linked }, {}), view: null };
    const host = await renderMap(data);
    const links = [...host.querySelectorAll<HTMLAnchorElement>('.map-places a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      listing,
      new URL(hostile).href,
    ]);
    for (const link of links) {
      expect(link.textContent).toBe('Open listing ↗');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(host.querySelector('.map-places img, .map-places b')).toBeNull();
  });

  it('opens a marker link the way a link component does, through GenUi.openUrl', async () => {
    restoreLayout = layOutMapHost();
    const openUrl = vi.spyOn(GenUi.prototype, 'openUrl').mockImplementation(() => undefined);
    try {
      const parsed = parseUiSpec(JSON.stringify({ ui: [{ type: 'map', markers: linked }] }));
      await TestBed.configureTestingModule({ imports: [GenUi] }).compileComponents();
      const fixture = TestBed.createComponent(GenUi);
      fixture.componentRef.setInput('spec', parsed);
      fixture.componentRef.setInput('stateKey', 'm3:0');
      await settle(fixture);
      const map = fixture.debugElement.query(By.directive(GenUiMap)).componentInstance as GenUiMap;
      const clicks: MapLinkClick[] = [];
      map.openLink.subscribe((click) => clicks.push(click));

      const link = popups(map)[0]?.querySelector('a');
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      link?.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(clicks).toEqual([{ event: click, url: listing }]);
      expect(openUrl).toHaveBeenCalledExactlyOnceWith(click, listing);

      const listed = fixture.nativeElement.querySelector('.map-list a') as HTMLAnchorElement;
      listed.click();
      expect(openUrl).toHaveBeenCalledTimes(2);
      expect(openUrl.mock.calls[1]?.[1]).toBe(listing);
    } finally {
      openUrl.mockRestore();
    }
  });
});
