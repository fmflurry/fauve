import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ComputerActionAnswer, ComputerActionInput, ComputerView } from '@fauve/shared';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';
import { ComputersUseCase } from '@/modules/bots/application/use-cases/computers.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';

const mac: ComputerView = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'MacBook',
  platform: 'darwin',
  supported: true,
  enabled: true,
  online: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: { width: 1280, height: 800 },
  lastSeenAt: '2026-11-17T10:00:00.000Z',
};

const shot: ComputerActionAnswer = {
  ok: true,
  message: 'Took a screenshot.',
  screenshotPng: 'aGk=',
  width: 1280,
  height: 800,
};

class FakeComputers {
  computers: ComputerView[] | Error = [mac];
  readonly acts: {
    id: string;
    action: ComputerActionInput;
    answer: Subject<ComputerActionAnswer>;
  }[] = [];

  list() {
    return this.computers instanceof Error ? throwError(() => this.computers) : of(this.computers);
  }

  act(id: string, action: ComputerActionInput) {
    const answer = new Subject<ComputerActionAnswer>();
    this.acts.push({ id, action, answer });
    return answer.asObservable();
  }
}

const tokenRead = () => Promise.resolve();

function setup() {
  const useCase = new FakeComputers();
  const connection = {
    activeId: signal<string | null>('server-a'),
    prepare: () => Promise.resolve(),
  };
  TestBed.configureTestingModule({
    providers: [
      ComputersFacade,
      { provide: ComputersUseCase, useValue: useCase },
      { provide: GatewayConnection, useValue: connection },
    ],
  });
  return { facade: TestBed.inject(ComputersFacade), useCase, connection };
}

describe('ComputersFacade', () => {
  it('lists the computers', async () => {
    const { facade } = setup();
    facade.load();
    expect(facade.loading()).toBe(true);
    await tokenRead();
    expect(facade.computers()).toEqual([mac]);
    expect(facade.loading()).toBe(false);
  });

  it('keeps the gateway sentence when the list fails', async () => {
    const { facade, useCase } = setup();
    useCase.computers = new GatewayRequestError('unavailable', 'Gateway unavailable');
    facade.load();
    await tokenRead();
    expect(facade.error()).toBe('Gateway unavailable');
  });

  it('opens a computer on a fresh screenshot, then shows the screen each action leaves', async () => {
    const { facade, useCase } = setup();
    facade.load();
    await tokenRead();
    facade.open(mac.id);
    expect(facade.selected()).toEqual(mac);
    expect(useCase.acts[0]?.action).toEqual({ kind: 'screenshot' });
    expect(facade.busy()).toBe(true);
    expect(facade.message()).toBe('Sending…');
    facade.act({ kind: 'key', key: 'Return' });
    expect(useCase.acts).toHaveLength(1);
    useCase.acts[0]?.answer.next(shot);
    expect(facade.busy()).toBe(false);
    expect(facade.screen()).toEqual({
      url: 'data:image/png;base64,aGk=',
      width: 1280,
      height: 800,
    });
    expect(facade.message()).toBe('Took a screenshot.');
    expect(facade.failed()).toBe(false);
  });

  it('batches typing and scrolling in order behind the pending action', () => {
    const { facade, useCase } = setup();
    facade.open(mac.id);
    useCase.acts[0]?.answer.next(shot);
    facade.act({ kind: 'click', x: 30, y: 80 });
    facade.act({ kind: 'type', text: 'Hi' });
    facade.act({ kind: 'type', text: '!' });
    facade.act({ kind: 'key', key: 'Return' });
    facade.act({ kind: 'scroll', x: 3, y: 7, dx: 1, dy: 5 });
    facade.act({ kind: 'scroll', x: 3, y: 7, dx: 0, dy: 2 });
    expect(useCase.acts).toHaveLength(2);
    useCase.acts[1]?.answer.next(shot);
    expect(useCase.acts[2]?.action).toEqual({ kind: 'type', text: 'Hi!' });
    useCase.acts[2]?.answer.next(shot);
    expect(useCase.acts[3]?.action).toEqual({ kind: 'key', key: 'Return' });
    useCase.acts[3]?.answer.next(shot);
    expect(useCase.acts[4]?.action).toEqual({ kind: 'scroll', x: 3, y: 7, dx: 1, dy: 7 });
    useCase.acts[4]?.answer.next(shot);
    expect(facade.busy()).toBe(false);
  });

  it('discards unsent keys on failure or close, including across a reopen', () => {
    const { facade, useCase } = setup();
    facade.open(mac.id);
    useCase.acts[0]?.answer.next(shot);
    facade.act({ kind: 'click', x: 10, y: 15 });
    facade.act({ kind: 'type', text: 'old' });
    useCase.acts[1]?.answer.next({ ...shot, ok: false });
    expect(useCase.acts).toHaveLength(2);
    facade.act({ kind: 'screenshot' });
    facade.act({ kind: 'key', key: 'Return' });
    facade.close();
    facade.open(mac.id);
    useCase.acts[2]?.answer.next(shot);
    useCase.acts[3]?.answer.next(shot);
    expect(useCase.acts).toHaveLength(4);
  });

  it('keeps the last screen and shows why when an action fails', async () => {
    const { facade, useCase } = setup();
    facade.open(mac.id);
    useCase.acts[0]?.answer.next(shot);
    facade.act({ kind: 'click', x: 1, y: 2 });
    useCase.acts[1]?.answer.next({
      ok: false,
      message: 'Fauve asked macOS for Accessibility on this computer.',
      screenshotPng: null,
      width: null,
      height: null,
    });
    expect(facade.failed()).toBe(true);
    expect(facade.screen()?.url).toBe('data:image/png;base64,aGk=');
    facade.act({ kind: 'screenshot' });
    useCase.acts[2]?.answer.error(
      new GatewayRequestError('computer_unavailable', 'MacBook is offline.'),
    );
    expect(facade.message()).toBe('MacBook is offline.');
    expect(facade.busy()).toBe(false);
  });

  it('drops a late answer for a computer the owner closed', () => {
    const { facade, useCase } = setup();
    facade.open(mac.id);
    facade.close();
    useCase.acts[0]?.answer.next(shot);
    expect(facade.screen()).toBeNull();
    expect(facade.selected()).toBeNull();
  });

  it('drops an old answer after the owner closed and reopened the same computer', () => {
    const { facade, useCase } = setup();
    facade.open(mac.id);
    facade.close();
    facade.open(mac.id);
    useCase.acts[0]?.answer.next(shot);
    expect(facade.busy()).toBe(true);
    expect(facade.screen()).toBeNull();
    useCase.acts[1]?.answer.next(shot);
    expect(facade.busy()).toBe(false);
    expect(facade.screen()?.width).toBe(1280);
  });

  it('reads the list again on another server', async () => {
    const { facade, useCase, connection } = setup();
    facade.open(mac.id);
    connection.activeId.set('server-b');
    TestBed.tick();
    await tokenRead();
    expect(facade.selected()).toBeNull();
    expect(facade.computers()).toEqual([mac]);
    expect(useCase.acts).toHaveLength(1);
  });

  it('keeps the computers in its store, and ends the loading flag when a read fails', async () => {
    const { facade, useCase } = setup();
    facade.load();
    await tokenRead();
    expect(facade.store.get('COMPUTERS')().status).toBe('Success');

    useCase.computers = new GatewayRequestError('unavailable', 'Gateway unavailable');
    facade.load();
    await tokenRead();

    expect(facade.loading()).toBe(false);
    expect(facade.computers()).toEqual([mac]);
  });
});
