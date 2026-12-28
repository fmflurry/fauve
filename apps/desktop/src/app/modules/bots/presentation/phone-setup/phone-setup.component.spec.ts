import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { expect, it, vi } from 'vitest';
import type { PairingCode } from '@fauve/shared';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';
import { pairingOrigin } from '@/connection/pairing-address';
import { PhoneSetup } from './phone-setup.component';

it('accepts only a remote HTTPS origin for pairing', () => {
  expect(pairingOrigin('https://mini.example.com:4938/')).toBe('https://mini.example.com:4938');
  for (const url of [
    'http://mini.test',
    'https://localhost',
    'https://127.0.0.1',
    'https://[::1]',
    'https://user:pass@mini.test',
    'https://mini.test/path',
    'https://mini.test?code=value',
    'https://mini.test/#token',
  ])
    expect(pairingOrigin(url)).toBeNull();
});

it('requires a deliberate request, then replaces the QR with a confirmation after redemption', async () => {
  vi.useFakeTimers();
  try {
    const pairing = signal<PairingCode | null>(null);
    const pairingState = vi.fn(async () => 'paired');
    const pairDevice = vi.fn(() =>
      pairing.set({
        id: '00000000-0000-4000-8000-000000000001',
        code: 'ABCD2345',
        name: 'Phone',
        platform: 'ios',
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      }),
    );
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ServerSettingsFacade,
          useValue: {
            pairing,
            pairingState,
            pairDevice,
            pairingBusy: signal(false),
            pairingError: signal(null),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(PhoneSetup);
    fixture.componentRef.setInput('address', 'https://mini.test');
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('fauve-assembly-guide')).toBeNull();
    expect(root.querySelector('.manual summary')?.textContent).toContain('Use a code');
    expect(pairDevice).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('.primary')?.click();
    fixture.detectChanges();
    expect(root.querySelector('.frame img')).toBeTruthy();
    expect(root.querySelector('fauve-transmission')).toBeNull();
    expect(root.querySelector('fauve-assembly-guide')?.getAttribute('data-pose')).toBe('split');
    const fallback = root.querySelector<HTMLElement>('.manual summary')!;
    fallback.click();
    fixture.detectChanges();
    expect(root.querySelector('.manual .code')?.textContent).toBe('ABCD2345');
    expect(pairDevice).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2100);
    fixture.detectChanges();
    expect(pairingState).toHaveBeenCalledOnce();
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('fauve-assembly-guide')).toBeNull();
    expect(root.querySelector('fauve-transmission')).toBeTruthy();
    expect(root.textContent).toContain('Phone connected.');
    fixture.destroy();
  } finally {
    vi.useRealTimers();
  }
});

it('copies a computer pairing link only on request, with the code in the fragment', async () => {
  const writeText = vi.fn(async () => {});
  const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  try {
    const pairing = signal<PairingCode | null>({
      name: 'Mac',
      platform: 'darwin',
      code: 'ABCD2345',
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ServerSettingsFacade,
          useValue: { pairing, pairingBusy: signal(false), pairingError: signal(null) },
        },
      ],
    });
    const fixture = TestBed.createComponent(PhoneSetup);
    fixture.componentRef.setInput('address', 'https://mini.test:4938/');
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(writeText).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('.confirmation button')!.click();
    await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith('https://mini.test:4938/pair#ABCD2345');
    fixture.destroy();
  } finally {
    if (old) Object.defineProperty(navigator, 'clipboard', old);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('disables pairing while restarting and clears the notice when the supervisor returns to running', async () => {
  const { GatewaySupervisor } = await import('@/connection/gateway-supervisor');
  const phase = signal<'running' | 'restarting'>('running');
  const pairing = signal<PairingCode | null>(null);
  TestBed.configureTestingModule({
    providers: [
      { provide: GatewaySupervisor, useValue: { phase } },
      {
        provide: ServerSettingsFacade,
        useValue: { pairing, pairingBusy: signal(false), pairingError: signal(null) },
      },
    ],
  });
  const fixture = TestBed.createComponent(PhoneSetup);
  fixture.componentRef.setInput('address', 'https://mini.test:4938');
  fixture.detectChanges();
  const vm = fixture.componentInstance;
  vm.restarting.set(true);
  vm.problem.set('The gateway is restarting. Wait until it is available before pairing.');
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  expect(root.querySelector<HTMLButtonElement>('.primary')?.disabled).toBe(true);
  phase.set('restarting');
  fixture.detectChanges();
  phase.set('running');
  fixture.detectChanges();
  expect(vm.restarting()).toBe(false);
  expect(vm.problem()).toBe('');
  expect(root.querySelector<HTMLButtonElement>('.primary')?.disabled).toBe(false);
  fixture.destroy();
});

it('rejects privileged HTTPS ports before opening certificate dialogs', async () => {
  const pairing = signal<PairingCode | null>(null);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ServerSettingsFacade,
        useValue: { pairing, pairingBusy: signal(false), pairingError: signal(null) },
      },
    ],
  });
  const fixture = TestBed.createComponent(PhoneSetup);
  fixture.componentRef.setInput('address', 'https://mini.test');
  fixture.detectChanges();
  await fixture.componentInstance.certificate();
  expect(fixture.componentInstance.problem()).toContain('1023');
  fixture.destroy();
});

it('tracks configuring only during active mutations and not passive detection', async () => {
  const pairing = signal<PairingCode | null>(null);
  let resolveInvoke: ((value: [string, boolean] | null) => void) | undefined;
  const invoke = vi.fn(
    () =>
      new Promise<[string, boolean] | null>((resolve) => {
        resolveInvoke = resolve;
      }),
  );
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ServerSettingsFacade,
        useValue: { pairing, pairingBusy: signal(false), pairingError: signal(null) },
      },
    ],
  });
  const fixture = TestBed.createComponent(PhoneSetup);
  const vm = fixture.componentInstance;
  Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
  try {
    const passive = vm.detect(false);
    expect(vm.busy()).toBe(true);
    expect(vm.configuring()).toBe(false);
    resolveInvoke?.(null);
    await passive;

    const active = vm.detect(true);
    expect(vm.busy()).toBe(true);
    expect(vm.configuring()).toBe(true);
    resolveInvoke?.(null);
    await active;
    expect(vm.configuring()).toBe(false);
  } finally {
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    fixture.destroy();
  }
});
