import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import type { Place } from '@fauve/shared';
import { Subject, filter, map } from 'rxjs';
import { ScreenHistory } from '@/core/screen-history';
import { placeAt, placeLink, samePlace } from '@/modules/bots/core/rules/places';

/** The part of the app the address names: a board, a channel, a sketch, a plugin, or none. */
@Injectable({ providedIn: 'root' })
export class PlaceRoute {
  private readonly router = inject(Router);
  private readonly screens = inject(ScreenHistory);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  readonly place = computed(() => placeAt(this.url()), { equal: samePlace });
  private readonly shownSubject = new Subject<Place>();
  /** The companion opened something itself. */
  readonly shown = this.shownSubject.asObservable();

  show(place: Place): void {
    const path = this.url().split(/[?#]/, 1)[0];
    // Elsewhere, in the settings, the owner may have a form half filled in.
    if (path !== '/' && this.place() === null) return;
    this.shownSubject.next(place);
    this.go(place);
  }

  go(place: Place | null): void {
    const link = place === null ? '/' : placeLink(place);
    // On a phone the conversation is on the history stack: it has to leave it first.
    this.screens.navigateAfterClose(() => void this.router.navigateByUrl(link));
  }
}
