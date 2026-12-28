import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { ComputerActionAnswer, ComputerActionInput, ComputerView } from '@fauve/shared';
import { EMPTY, Subject, of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';
import { ComputerAgent } from '@/modules/bots/application/services/computer-agent';
import { ComputersUseCase } from '@/modules/bots/application/use-cases/computers.use-case';
import type {
  ComputerPermission,
  ComputerShellStatus,
} from '@/modules/bots/core/ports/computers.port';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';
import { ComputersSection } from '@/modules/bots/presentation/computers-section/computers-section.component';

const ownId = '22222222-2222-4222-8222-222222222222';
const mac: ComputerView = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Mac mini',
  platform: 'darwin',
  supported: true,
  enabled: true,
  online: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: { width: 1280, height: 800 },
  lastSeenAt: '2026-11-17T10:00:00.000Z',
};

class FakeAgent {
  available = true;
  readonly id = ownId;
  readonly enabled = signal(true);
  readonly status = signal<ComputerShellStatus | null>({
    supported: true,
    platform: 'darwin',
    name: 'MacBook',
    screenRecording: false,
    accessibility: true,
    screen: { width: 1280, height: 800 },
  });
  readonly problem = signal<string | null>(null);
  readonly lastAction = signal<string | null>(null);
  readonly asked: ComputerPermission[] = [];

  setEnabled(enabled: boolean): void {
    this.enabled.set(enabled);
  }

  refreshStatus(): Promise<void> {
    return Promise.resolve();
  }

  requestPermission(kind: ComputerPermission): Promise<void> {
    this.asked.push(kind);
    return Promise.resolve();
  }
}

class FakeComputers {
  computers: ComputerView[] = [mac, { ...mac, id: ownId, name: 'MacBook' }];
  readonly acts: { action: ComputerActionInput; answer: Subject<ComputerActionAnswer> }[] = [];

  list() {
    return of(this.computers);
  }

  act(_id: string, action: ComputerActionInput) {
    const answer = new Subject<ComputerActionAnswer>();
    this.acts.push({ action, answer });
    return answer.asObservable();
  }
}

async function render(change?: (agent: FakeAgent, computers: FakeComputers) => void): Promise<{
  fixture: ComponentFixture<ComputersSection>;
  agent: FakeAgent;
  computers: FakeComputers;
  host: HTMLElement;
}> {
  const agent = new FakeAgent();
  const computers = new FakeComputers();
  change?.(agent, computers);
  TestBed.configureTestingModule({
    imports: [ComputersSection],
    providers: [
      ComputersFacade,
      { provide: FullscreenPort, useValue: { changes: () => EMPTY } },
      { provide: ComputerAgent, useValue: agent },
      { provide: ComputersUseCase, useValue: computers },
      {
        provide: GatewayConnection,
        useValue: { activeId: signal('server-a'), prepare: () => Promise.resolve() },
      },
    ],
  });
  const fixture = TestBed.createComponent(ComputersSection);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, agent, computers, host: fixture.nativeElement as HTMLElement };
}

function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label || entry.getAttribute('aria-label') === label,
  );
  if (found === undefined) {
    throw new Error(`no ${label} button`);
  }
  return found;
}

describe('ComputersSection', () => {
  it('turns computer use off on this device from its switch', async () => {
    const { fixture, agent, host } = await render();
    const toggle = host.querySelector<HTMLInputElement>(
      '[data-this-computer] input[role="switch"]',
    );
    expect(toggle?.checked).toBe(true);
    toggle?.click();
    fixture.detectChanges();
    expect(agent.enabled()).toBe(false);
    expect(host.querySelector('[data-permission]')).toBeNull();
  });

  it('asks macOS for a permission this computer lacks', async () => {
    const { fixture, agent, host } = await render();
    const screen = host.querySelector('[data-permission="screenRecording"]');
    expect(screen?.textContent).toContain('Not allowed');
    expect(host.querySelector('[data-permission="accessibility"] button')).toBeNull();
    button(host, 'Ask macOS').click();
    await fixture.whenStable();
    expect(agent.asked).toEqual(['screenRecording']);
  });

  it('says a browser session cannot be controlled, and still lists the computers', async () => {
    const { host } = await render((agent) => {
      agent.available = false;
    });
    expect(host.querySelector('[data-this-computer]')?.textContent).toContain(
      'This is a browser session',
    );
    expect(host.querySelector('input[role="switch"]')).toBeNull();
    expect(host.querySelectorAll('[data-computer]')).toHaveLength(2);
  });

  it('lists each computer with its state, and blocks one that cannot be controlled', async () => {
    const { host } = await render((_agent, computers) => {
      computers.computers = [mac, { ...mac, id: ownId, name: 'MacBook', online: false }];
    });
    const rows = [...host.querySelectorAll('[data-computer]')];
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual([
      'Mac mini',
      'MacBook (this computer)',
    ]);
    expect(rows.map((row) => row.querySelector('.block')?.textContent?.trim())).toEqual([
      'Online',
      'Offline',
    ]);
    expect(button(host, 'Control MacBook').disabled).toBe(true);
    expect(button(host, 'Control Mac mini').disabled).toBe(false);
  });

  it('controls another computer: a screenshot, a click on it, typed text, and a key', async () => {
    const { fixture, computers, host } = await render();
    button(host, 'Control Mac mini').click();
    fixture.detectChanges();
    expect(computers.acts[0]?.action).toEqual({ kind: 'screenshot' });
    computers.acts[0]?.answer.next({
      ok: true,
      message: 'Took a screenshot.',
      screenshotPng: 'aGk=',
      width: 1280,
      height: 800,
    });
    fixture.detectChanges();
    const image = host.querySelector<HTMLImageElement>('[data-control] img');
    expect(image?.alt).toBe('The screen of Mac mini. Click to control it and type.');
    Object.defineProperty(image, 'clientWidth', { value: 640 });
    Object.defineProperty(image, 'clientHeight', { value: 400 });
    const click = new MouseEvent('click', { bubbles: true });
    Object.defineProperty(click, 'offsetX', { value: 320 });
    Object.defineProperty(click, 'offsetY', { value: 100 });
    image?.dispatchEvent(click);
    fixture.detectChanges();
    expect(computers.acts[1]?.action).toEqual({
      kind: 'click',
      x: 640,
      y: 200,
      button: 'left',
      double: false,
    });
    computers.acts[1]?.answer.next({
      ok: true,
      message: 'Clicked at 640,200.',
      screenshotPng: 'aGk=',
      width: 1280,
      height: 800,
    });
    fixture.detectChanges();
    expect(host.querySelector('[data-control] [role="status"]')?.textContent).toContain(
      'Clicked at 640,200.',
    );
    const field = host.querySelector<HTMLInputElement>('[data-control] input');
    if (field === null) {
      throw new Error('no field');
    }
    field.value = 'hello';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(host, 'Type').click();
    fixture.detectChanges();
    expect(computers.acts[2]?.action).toEqual({ kind: 'type', text: 'hello' });
    computers.acts[2]?.answer.next({
      ok: false,
      message: 'Fauve asked macOS for Accessibility on this computer.',
      screenshotPng: null,
      width: null,
      height: null,
    });
    fixture.detectChanges();
    expect(host.querySelector('[data-control] [role="alert"]')?.textContent).toContain(
      'asked macOS for Accessibility',
    );
    button(host, 'Keys').click();
    fixture.detectChanges();
    button(host, '⌘ Space').click();
    expect(computers.acts[3]?.action).toEqual({ kind: 'key', key: 'space', modifiers: ['cmd'] });
    button(host, 'Close').click();
    fixture.detectChanges();
    expect(host.querySelector('[data-control]')).toBeNull();
  });
});
