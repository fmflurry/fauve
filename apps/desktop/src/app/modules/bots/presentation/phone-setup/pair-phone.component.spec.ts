import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { PAIRING_ORIGIN, PairPhone } from './pair-phone.component';

const previous = location.href;
afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState(null, '', previous);
});

async function scan(code: string, origin: string | null, existing = false, failed = false) {
  history.replaceState(null, '', '/pair#' + code);
  const pair = vi.fn(async () => {
    expect(location.hash).toBe('');
    if (failed) throw new Error('Already used');
  });
  const connection = {
    prepare: async () => {},
    connections: () => (existing ? [{}] : []),
    pair,
    activeId: () => 'phone',
    tokenKept: () => true,
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PAIRING_ORIGIN, useValue: origin },
      { provide: GatewayConnection, useValue: connection },
    ],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(PairPhone);
  expect(location.hash).toBe('');
  await fixture.whenStable();
  return { pair, navigate, message: fixture.componentInstance.message() };
}

it('uses only the HTTPS origin serving the app and replaces the scan page', async () => {
  const { pair, navigate } = await scan('ABCD2345', 'https://mini.test');
  expect(pair).toHaveBeenCalledWith('https://mini.test', 'ABCD2345');
  expect(navigate).toHaveBeenCalledWith('/', { replaceUrl: true });
});
it.each<[string, string | null]>([
  ['ABCD2345', null],
  ['ABCD2345', 'http://mini.test'],
  ['bad', 'https://mini.test'],
  ['ABCD2345?url=other', 'https://mini.test'],
])('rejects invalid scans and unhosted apps (%s, %s)', async (code, origin) => {
  expect((await scan(code, origin)).pair).not.toHaveBeenCalled();
});
it('leaves existing connections alone', async () => {
  const { pair, message } = await scan('ABCD2345', 'https://mini.test', true);
  expect(pair).not.toHaveBeenCalled();
  expect(message).toContain('unchanged');
});
it('explains how to retry a refused scan without displaying the code', async () => {
  const { navigate, message } = await scan('ABCD2345', 'https://mini.test', false, true);
  expect(navigate).not.toHaveBeenCalled();
  expect(message).toContain('scan a new code');
  expect(message).not.toContain('ABCD2345');
});
