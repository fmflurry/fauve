import type { DeviceDescriptor } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class DeviceOriginPort {
  abstract describe(): Observable<DeviceDescriptor | null>;
}
