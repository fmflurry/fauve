import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  mapMarkerLine,
  mapMarkerUrl,
  mapTileServer,
  uiMapLinkLabel,
  type UiMapData,
  type UiMapMarker,
  type UiMapView,
} from '@fauve/shared';
import { TileHealth } from './tile-health';

type Leaflet = typeof import('leaflet');

export type MapLinkClick = { readonly event: Event; readonly url: string };

function loadLeafletStyles(): void {
  if (document.querySelector('link[data-fauve-leaflet]') !== null) {
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'leaflet.css';
  link.dataset['fauveLeaflet'] = '';
  document.head.append(link);
}

@Component({
  selector: 'fauve-gen-ui-map',
  templateUrl: './gen-ui-map.component.html',
  styleUrl: './gen-ui-map.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GenUiMap {
  protected readonly tr = translate;

  readonly data = input.required<UiMapData>();
  readonly openLink = output<MapLinkClick>();
  protected readonly linkLabel = uiMapLinkLabel;

  protected readonly state = signal<'drawing' | 'drawn' | 'failed'>('drawing');
  protected readonly tilesFailed = signal(false);
  protected readonly places = computed(() =>
    this.data().markers.map((marker) => ({
      line: mapMarkerLine(marker, this.data().legend),
      url: mapMarkerUrl(marker.url),
    })),
  );
  protected readonly summary = computed(() => {
    const count = this.data().markers.length;
    return translate('Map with {0} {1}', count, count === 1 ? 'place' : 'places');
  });

  private readonly host = viewChild<ElementRef<HTMLElement>>('host');
  private leaflet: Leaflet | null = null;
  private map: import('leaflet').Map | null = null;
  private layer: import('leaflet').LayerGroup | null = null;
  private drawnFor: string | null = null;
  private readonly tiles = new TileHealth();
  private readonly injector = inject(Injector);
  private drawing: Promise<void> = Promise.resolve();
  private destroyed = false;

  constructor() {
    effect(() => {
      const data = this.data();
      untracked(() => this.queueDraw(data));
    });
    afterNextRender(() => this.queueDraw(this.data()));
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.removeMap();
    });
  }

  private queueDraw(data: UiMapData): void {
    this.drawing = this.drawing.then(() => this.draw(data));
  }

  private removeMap(): void {
    this.map?.remove();
    this.map = null;
    this.layer = null;
  }

  private rendered(): Promise<void> {
    return new Promise((done) => afterNextRender(() => done(), { injector: this.injector }));
  }

  private async load(): Promise<Leaflet> {
    if (this.leaflet === null) {
      loadLeafletStyles();
      this.leaflet = await import('leaflet/dist/leaflet-src.esm.js');
    }
    return this.leaflet;
  }

  private async draw(data: UiMapData): Promise<void> {
    const element = this.host()?.nativeElement;
    const key = JSON.stringify(data);
    if (element === undefined || this.drawnFor === key) {
      return;
    }
    this.drawnFor = key;
    if (data.view === null) {
      this.state.set('failed');
      return;
    }
    try {
      const L = await this.load();
      if (this.destroyed) {
        return;
      }
      if (this.state() !== 'drawn') {
        this.state.set('drawn');
        await this.rendered();
        if (this.destroyed) {
          return;
        }
      }
      const map = this.map ?? this.createMap(L, element);
      this.layer?.clearLayers();
      for (const marker of data.markers) {
        this.layer?.addLayer(this.marker(L, marker));
      }
      map.invalidateSize(false);
      this.showView(L, map, data.view);
    } catch {
      this.removeMap();
      this.state.set('failed');
    }
  }

  private createMap(L: Leaflet, element: HTMLElement): import('leaflet').Map {
    const map = L.map(element, {
      attributionControl: false,
      scrollWheelZoom: false,
      zoomSnap: 0.5,
    });
    L.control.attribution({ prefix: false }).addTo(map);
    L.tileLayer(mapTileServer.url, {
      maxZoom: mapTileServer.maxZoom,
      attribution: mapTileServer.attribution,
      referrerPolicy: 'strict-origin-when-cross-origin',
    })
      .on('tileload', () => {
        this.tiles.tileLoaded();
        this.tilesFailed.set(false);
      })
      .on('tileerror', () => this.tiles.tileFailed())
      .on('load', () => this.tilesFailed.set(this.tiles.failed))
      .addTo(map);
    this.map = map;
    this.layer = L.layerGroup().addTo(map);
    return map;
  }

  private showView(L: Leaflet, map: import('leaflet').Map, view: UiMapView): void {
    if (view.kind === 'fixed') {
      map.setView([...view.center], view.zoom);
      return;
    }
    const [south, north] = view.bounds;
    const bounds = L.latLngBounds([...south], [...north]);
    const fit = map.getBoundsZoom(bounds, false, L.point(56, 56));
    map.setView(
      bounds.getCenter(),
      Number.isFinite(fit) ? Math.min(fit, view.maxZoom) : view.maxZoom,
    );
  }

  private marker(L: Leaflet, marker: UiMapMarker): import('leaflet').CircleMarker {
    const circle = L.circleMarker([marker.lat, marker.lng], {
      radius: 8,
      color: '#ffffff',
      weight: 2,
      fillColor: marker.color,
      fillOpacity: 0.95,
    });
    if (marker.label.length > 0) {
      circle.bindTooltip(this.textNode('span', marker.label), {
        direction: 'top',
        offset: [0, -6],
      });
    }
    const popup = document.createElement('div');
    popup.className = 'fauve-map-popup';
    popup.append(this.textNode('strong', marker.label || `${marker.lat}, ${marker.lng}`));
    if (marker.detail !== null) {
      popup.append(this.textNode('p', marker.detail));
    }
    const link = this.linkNode(marker.url);
    if (link !== null) {
      popup.append(link);
    }
    circle.bindPopup(popup);
    return circle;
  }

  private linkNode(value: string | null): HTMLAnchorElement | null {
    const url = mapMarkerUrl(value);
    if (url === null) {
      return null;
    }
    const link = document.createElement('a');
    link.className = 'fauve-map-link';
    link.href = url;
    link.rel = 'noopener noreferrer';
    link.textContent = uiMapLinkLabel;
    link.addEventListener('click', (event) => this.open(event, url));
    return link;
  }

  protected open(event: Event, url: string): void {
    event.preventDefault();
    this.openLink.emit({ event, url });
  }

  private textNode(tag: string, text: string): HTMLElement {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
}
