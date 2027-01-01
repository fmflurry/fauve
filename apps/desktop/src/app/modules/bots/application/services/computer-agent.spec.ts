import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
  ComputerAction,
  ComputerCommand,
  ComputerRegistration,
  ComputerResult,
} from '@fauve/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ComputerAgent } from '@/modules/bots/application/services/computer-agent';
import { ComputersUseCase } from '@/modules/bots/application/use-cases/computers.use-case';
import {
  ComputerShellPort,
  type ComputerPermission,
  type ComputerShellStatus,
} from '@/modules/bots/core/ports/computers.port';

const mac: ComputerShellStatus = {
  supported: true,
  platform: 'darwin',
  name: 'MacBook',
  screenRecording: true,
  accessibility: true,
  screen: { width: 1280, height: 800 },
};

class FakeShell extends ComputerShellPort {
  current: ComputerShellStatus = mac;
  inShell = true;
  readonly performed: ComputerAction[] = [];
  readonly asked: ComputerPermission[] = [];
  failure: string | null = null;
  onPerform: (() => void) | null = null;

  available(): boolean {
    return this.inShell;
  }

  status(): Promise<ComputerShellStatus> {
    return Promise.resolve(this.current);
  }

  requestPermission(kind: ComputerPermission): Promise<boolean> {
    this.asked.push(kind);
    this.current = { ...this.current, [kind]: true };
    return Promise.resolve(true);
  }

  perform(action: ComputerAction): Promise<Uint8Array> {
    this.performed.push(action);
    this.onPerform?.();
    return this.failure === null
      ? Promise.resolve(Uint8Array.from([104, 105]))
      : Promise.reject(new Error(this.failure));
  }
}

class FakeComputers {
  readonly polls: ComputerRegistration[] = [];
  readonly answers: { commandId: string; result: ComputerResult }[] = [];
  readonly removed: string[] = [];
  queued: ComputerCommand[] = [];
  refuse = false;

  poll(_id: string, registration: ComputerRegistration, signal: AbortSignal) {
    this.polls.push(registration);
    if (this.refuse) {
      return Promise.reject(new Error('The gateway refused this computer'));
    }
    const commands = this.queued.splice(0);
    if (commands.length > 0) {
      return Promise.resolve(commands);
    }
    return new Promise<ComputerCommand[]>((resolve) => {
      signal.addEventListener('abort', () => resolve([]), { once: true });
    });
  }

  refuseScreenshots = false;

  answer(_id: string, commandId: string, result: ComputerResult) {
    this.answers.push({ commandId, result });
    return this.refuseScreenshots && result.screenshotPng !== undefined
      ? Promise.reject(new Error('Command result is invalid'))
      : Promise.resolve();
  }

  unregister(id: string) {
    this.removed.push(id);
    return Promise.resolve();
  }
}

const settle = async (): Promise<void> => {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
  }
  TestBed.tick();
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
  }
};

function setup(inShell = true) {
  const shell = new FakeShell();
  shell.inShell = inShell;
  const computers = new FakeComputers();
  const connection = {
    activeId: signal<string | null>('server-a'),
    prepare: () => Promise.resolve(),
  };
  TestBed.configureTestingModule({
    providers: [
      ComputerAgent,
      { provide: ComputerShellPort, useValue: shell },
      { provide: ComputersUseCase, useValue: computers },
      { provide: GatewayConnection, useValue: connection },
    ],
  });
  const agent = TestBed.inject(ComputerAgent);
  agent.retryMs = 1;
  return { agent, shell, computers, connection };
}

beforeEach(() => localStorage.clear());
afterEach(() => TestBed.inject(ComputerAgent).stop());

describe('ComputerAgent', () => {
  it('keeps one random id for this device', () => {
    const { agent } = setup();
    expect(agent.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(localStorage.getItem('fauve.computerId')).toBe(agent.id);
  });

  it('registers this computer with the gateway, on by default', async () => {
    const { agent, computers } = setup();
    await settle();
    expect(agent.enabled()).toBe(true);
    expect(computers.polls[0]).toEqual({
      name: 'MacBook',
      platform: 'darwin',
      supported: true,
      enabled: true,
      permissions: { screenRecording: true, accessibility: true },
      screen: { width: 1280, height: 800 },
    });
    expect(agent.status()).toEqual(mac);
  });

  it('runs each action it is handed and answers with the screenshot', async () => {
    const { agent, shell, computers } = setup();
    computers.queued = [{ id: 'c1', action: { kind: 'type', text: 'hi' } }];
    await settle();
    expect(shell.performed).toEqual([{ kind: 'type', text: 'hi' }]);
    expect(computers.answers).toEqual([
      {
        commandId: 'c1',
        result: { ok: true, message: 'Typed 2 characters.', screenshotPng: 'aGk=' },
      },
    ]);
    expect(agent.lastAction()).toBe('Typed 2 characters.');
  });

  it('acknowledges intermediate input and release without sending an image', async () => {
    const { computers } = setup();
    computers.queued = [
      { id: 'one', action: { kind: 'type', text: 'hi' }, capture: 'none' },
      { id: 'two', action: { kind: 'release' } },
    ];
    await settle();
    await settle();
    expect(computers.answers).toEqual([
      { commandId: 'one', result: { ok: true, message: 'Typed 2 characters.' } },
      { commandId: 'two', result: { ok: true, message: 'Released.' } },
    ]);
  });

  it('answers with the shell sentence when the action failed', async () => {
    const { shell, computers } = setup();
    shell.failure = 'Fauve asked macOS for Accessibility on this computer.';
    computers.queued = [{ id: 'c1', action: { kind: 'screenshot' } }];
    await settle();
    expect(computers.answers).toEqual([
      {
        commandId: 'c1',
        result: { ok: false, message: 'Fauve asked macOS for Accessibility on this computer.' },
      },
    ]);
  });

  it('says the screenshot was too large when the gateway refused it, and goes on', async () => {
    const { computers } = setup();
    computers.refuseScreenshots = true;
    computers.queued = [
      { id: 'c1', action: { kind: 'screenshot' } },
      { id: 'c2', action: { kind: 'screenshot' } },
    ];
    await settle();
    await settle();
    expect(computers.answers.map((entry) => [entry.commandId, entry.result.ok])).toEqual([
      ['c1', true],
      ['c1', false],
      ['c2', true],
      ['c2', false],
    ]);
    expect(computers.answers[1]?.result.message).toBe(
      'The action ran, but its screenshot was too large to send.',
    );
  });

  it('refuses the rest of a batch once computer use is turned off mid-batch', async () => {
    const { agent, shell, computers } = setup();
    shell.onPerform = () => agent.stop();
    computers.queued = [
      { id: 'c1', action: { kind: 'screenshot' } },
      { id: 'c2', action: { kind: 'type', text: 'rm' } },
    ];
    await settle();
    expect(shell.performed).toEqual([{ kind: 'screenshot' }]);
    expect(computers.answers.map((entry) => [entry.commandId, entry.result.ok])).toEqual([
      ['c1', true],
      ['c2', false],
    ]);
    expect(computers.answers[1]?.result.message).toBe(
      'Computer use was turned off on this computer.',
    );
  });

  it('unregisters and stops polling when the owner turns computer use off', async () => {
    const { agent, computers } = setup();
    await settle();
    agent.setEnabled(false);
    await settle();
    expect(localStorage.getItem('fauve.computerUse')).toBe('off');
    expect(computers.removed).toEqual([agent.id]);
    const polls = computers.polls.length;
    await settle();
    expect(computers.polls).toHaveLength(polls);
  });

  it('starts off when this device turned it off before', async () => {
    localStorage.setItem('fauve.computerUse', 'off');
    const { agent, computers } = setup();
    await settle();
    expect(agent.enabled()).toBe(false);
    expect(computers.polls).toEqual([]);
  });

  it('never registers in a browser or on an unsupported platform', async () => {
    const browser = setup(false);
    await settle();
    expect(browser.agent.available).toBe(false);
    expect(browser.computers.polls).toEqual([]);
    TestBed.resetTestingModule();
    const other = setup();
    other.shell.current = { ...mac, supported: false, platform: 'windows' };
    other.agent.stop();
    other.agent.setEnabled(false);
    other.agent.setEnabled(true);
    await settle();
    expect(other.computers.polls).toEqual([]);
  });

  it('shows why the gateway refused it and tries again', async () => {
    const { agent, computers } = setup();
    computers.refuse = true;
    await settle();
    expect(agent.problem()).toBe('The gateway refused this computer');
    computers.refuse = false;
    computers.queued = [{ id: 'c1', action: { kind: 'screenshot' } }];
    await new Promise((resolve) => setTimeout(resolve, 5));
    await settle();
    expect(agent.problem()).toBeNull();
  });

  it('asks the OS for a permission and reads the new state', async () => {
    const { agent, shell } = setup();
    shell.current = { ...mac, accessibility: false };
    await agent.requestPermission('accessibility');
    expect(shell.asked).toEqual(['accessibility']);
    expect(agent.status()?.accessibility).toBe(true);
  });
});
