import { Injectable, inject } from '@angular/core';
import type { DeviceDescriptor } from '@fauve/shared';
import { defer, from, type Observable } from 'rxjs';
import { ComputerShellPort } from '@/modules/bots/core/ports/computers.port';
import { DeviceOriginPort } from '@/modules/bots/core/ports/device-origin.port';
import { describeDevice } from '@/modules/bots/core/rules/device-origin';

const computerIdKey = 'fauve.computerId';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Injectable()
export class DeviceOriginAdapter extends DeviceOriginPort {
  private readonly shell = inject(ComputerShellPort);

  describe(): Observable<DeviceDescriptor | null> {
    return defer(() => from(this.read()));
  }

  private async read(): Promise<DeviceDescriptor | null> {
    const desktop = this.shell.available();
    const machineName = desktop
      ? await this.shell.status().then(
          (status) => status.name,
          () => null,
        )
      : null;
    return describeDevice({
      desktop,
      userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
      maxTouchPoints: typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
      machineName,
      computerId: desktop ? storedComputerId() : null,
    });
  }
}

function storedComputerId(): string | null {
  try {
    const stored = localStorage.getItem(computerIdKey);
    return stored !== null && uuidPattern.test(stored) ? stored : null;
  } catch {
    return null;
  }
}
