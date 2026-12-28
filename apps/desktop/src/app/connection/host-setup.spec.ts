import { TestBed } from '@angular/core/testing';
import { Router, type UrlTree } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HOST_SHELL,
  HostSetup,
  firstRunGuard,
  type HostSetupState,
  type HostShell,
} from '@/connection/host-setup';

const bundled: HostSetupState = {
  kind: 'bundled',
  dataDir: null,
  defaultDataDir: '/data',
  needsDataDir: true,
  wizard: true,
  logFile: null,
};

describe('HostSetup', () => {
  let reads: number;
  let state: HostSetupState;
  let finished: number;

  beforeEach(() => {
    reads = 0;
    finished = 0;
    state = bundled;
    const shell: HostShell = {
      state: () => {
        reads += 1;
        return Promise.resolve(state);
      },
      chooseDataDir: () => Promise.resolve(),
      finish: () => {
        finished += 1;
        return Promise.resolve();
      },
      hideServer: () => Promise.resolve(),
      pickFolder: () => Promise.resolve(null),
    };
    TestBed.configureTestingModule({ providers: [{ provide: HOST_SHELL, useValue: shell }] });
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'];
  });

  it('never shows the wizard in a browser or on a phone', async () => {
    expect(await TestBed.inject(HostSetup).wizardPending()).toBe(false);
    expect(reads).toBe(0);
  });

  it('asks the shell once per launch, and not again once finished', async () => {
    (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'] = {};
    const setup = TestBed.inject(HostSetup);
    expect(await setup.wizardPending()).toBe(true);
    expect(setup.wizard()).toBe(true);
    expect(await setup.wizardPending()).toBe(true);
    expect(reads).toBe(1);
    await setup.finish('both');
    expect(finished).toBe(1);
    expect(setup.wizard()).toBe(false);
    expect(await setup.wizardPending()).toBe(false);
  });

  it('sends the home screen to the wizard only while it has steps', async () => {
    (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'] = {};
    const router = TestBed.inject(Router);
    const run = () =>
      TestBed.runInInjectionContext(() => firstRunGuard({} as never, {} as never)) as Promise<
        boolean | UrlTree
      >;
    expect(router.serializeUrl((await run()) as UrlTree)).toBe('/welcome');
    await TestBed.inject(HostSetup).finish('both');
    expect(await run()).toBe(true);
  });

  it('opens the app when the shell cannot answer', async () => {
    (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'] = {};
    state = { ...bundled, kind: 'external', wizard: false };
    expect(await TestBed.inject(HostSetup).wizardPending()).toBe(false);
  });
});
