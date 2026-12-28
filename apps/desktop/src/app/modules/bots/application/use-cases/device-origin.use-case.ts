import { Injectable, inject } from '@angular/core';
import type { DeviceDescriptor } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { DeviceOriginPort } from '@/modules/bots/core/ports/device-origin.port';

@Injectable()
export class DeviceOriginUseCase {
  private readonly port = inject(DeviceOriginPort);

  execute(): Observable<DeviceDescriptor | null> {
    return this.port.describe();
  }
}
