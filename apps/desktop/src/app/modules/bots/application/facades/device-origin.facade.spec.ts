import { TestBed } from '@angular/core/testing';
import type { DeviceDescriptor } from '@fauve/shared';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DeviceOriginFacade } from '@/modules/bots/application/facades/device-origin.facade';
import { DeviceOriginUseCase } from '@/modules/bots/application/use-cases/device-origin.use-case';
import { DeviceOriginPort } from '@/modules/bots/core/ports/device-origin.port';

const device: DeviceDescriptor = {
  kind: 'desktop',
  name: 'MacBook Demo',
  os: 'macOS',
  computerId: 'aaaa1111-2222-4333-8444-555555555555',
};

function setup(describe: DeviceOriginPort['describe']) {
  const port = { describe: vi.fn(describe) };
  TestBed.configureTestingModule({
    providers: [
      DeviceOriginFacade,
      DeviceOriginUseCase,
      { provide: DeviceOriginPort, useValue: port },
    ],
  });
  return { facade: TestBed.inject(DeviceOriginFacade), port };
}

describe('DeviceOriginFacade (ADR 0245)', () => {
  it('reads the device once and keeps it in the store', () => {
    const { facade, port } = setup(() => of(device));
    expect(facade.device()).toBeNull();
    facade.load();
    expect(facade.device()).toEqual(device);
    expect(facade.store.get('DEVICE')().data).toEqual(device);
    facade.load();
    expect(port.describe).toHaveBeenCalledTimes(1);
  });

  it('shows it loading until the shell answers', () => {
    const answer = new Subject<DeviceDescriptor | null>();
    const { facade } = setup(() => answer);
    facade.load();
    expect(facade.store.get('DEVICE')().isLoading).toBe(true);
    answer.next(device);
    answer.complete();
    expect(facade.device()).toEqual(device);
  });

  it('keeps no device when it cannot be read, so messages go without one', () => {
    const { facade } = setup(() => throwError(() => new Error('no shell')));
    facade.load();
    expect(facade.device()).toBeNull();
  });
});
