import { Injectable, computed, inject } from '@angular/core';
import type { DeviceDescriptor } from '@fauve/shared';
import { Loading, SkipIfCached, syncToStore } from 'flurryx';
import { EMPTY, catchError } from 'rxjs';
import { DeviceOriginStore } from '@/modules/bots/application/store/device-origin.store';
import { DeviceOriginUseCase } from '@/modules/bots/application/use-cases/device-origin.use-case';

@Injectable()
export class DeviceOriginFacade {
  readonly store = inject(DeviceOriginStore);
  private readonly useCase = inject(DeviceOriginUseCase);

  readonly device = computed<DeviceDescriptor | null>(
    () => this.store.get('DEVICE')().data ?? null,
  );

  @SkipIfCached('DEVICE', (facade: DeviceOriginFacade) => facade.store)
  @Loading('DEVICE', (facade: DeviceOriginFacade) => facade.store)
  load(): void {
    this.useCase
      .execute()
      .pipe(
        syncToStore(this.store, 'DEVICE'),
        catchError(() => EMPTY),
      )
      .subscribe();
  }
}
