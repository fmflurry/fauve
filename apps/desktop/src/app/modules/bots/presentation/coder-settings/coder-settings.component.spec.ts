import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import type { CoderSnapshot } from '@fauve/shared';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { GatewayConnection } from '@/connection/gateway-connection';
import { CoderSettings } from './coder-settings.component';

async function setup() {
  const agent = {
    id: 'codex',
    label: 'Codex',
    models: [{ id: 'one', label: 'One' }],
    state: 'ready' as const,
  };
  const data: CoderSnapshot = {
    self: 'gateway',
    revision: 'a',
    harness: true,
    useHarness: false,
    targets: [],
    machines: [
      { id: 'gateway', name: 'Mac mini', online: true, location: 'gateway', agents: [agent] },
      {
        id: 'paired',
        name: 'MacBook',
        online: true,
        location: 'client',
        agents: [{ ...agent, id: 'claude', label: 'Claude Code' }],
      },
    ],
  };
  const api = {
    get: vi.fn(async () => data),
    put: vi.fn(async () => ({ ...data, revision: 'b' })),
  };
  TestBed.configureTestingModule({
    imports: [CoderSettings],
    providers: [
      { provide: GatewayEndpoint, useValue: api },
      {
        provide: GatewayConnection,
        useValue: { activeId: signal('server'), mode: signal('client') },
      },
    ],
  });
  const fixture = TestBed.createComponent(CoderSettings);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const component = fixture.componentInstance;
  return { fixture, component, api, data };
}

it('shows discovered agents and clears stale choices when switching machines', async () => {
  const { component, fixture, api } = await setup();
  const el: HTMLElement = fixture.nativeElement;
  expect(el.textContent).toContain('MacBook');
  expect(el.textContent).toContain('Claude Code');
  component.start();
  component.name('Café Shop');
  component.update({ directory: '/gateway/shop', model: 'one', effort: 'low' });
  component.machine('paired');
  expect(component.draft()).toMatchObject({
    id: 'cafe-shop',
    directory: '',
    agent: 'claude',
    model: undefined,
    effort: undefined,
  });
  component.update({ directory: '/client/shop/', model: 'one', effort: ' high ' });
  await component.save();
  expect(api.put).toHaveBeenCalledWith('/v1/coder', {
    revision: 'a',
    save: {
      project: 'Café Shop',
      id: 'cafe-shop',
      directory: '/client/shop',
      model: 'one',
      effort: 'high',
      agent: 'claude',
      machineId: 'paired',
      bestFor: undefined,
    },
  });
  expect(component.notice()).toContain('/code [cafe-shop]');
  expect(component.draft()).toBeNull();
});

it('preserves the draft on a concurrent change and blocks duplicate shortcuts', async () => {
  const { component, api, data } = await setup();
  component.start();
  component.name('Cart');
  component.update({ directory: '/project' });
  api.put.mockRejectedValueOnce(new Error('Refresh before saving'));
  await component.save();
  expect(component.error()).toContain('Refresh');
  expect(component.draft()?.directory).toBe('/project');
  data.targets.push({ ...component.draft()!, available: true, busy: false, managed: false });
  await component.reload();
  await component.save();
  expect(api.put).toHaveBeenCalledTimes(1);
  expect(component.error()).toContain('already exists');
  component.confirmRemove('cart');
  await component.save('cart');
  expect(api.put).toHaveBeenLastCalledWith('/v1/coder', { revision: 'a', remove: 'cart' });
});

it('offers the coding workflow separately and only saves an explicit opt-in', async () => {
  const { fixture, api } = await setup();
  const el: HTMLElement = fixture.nativeElement;
  const guide = el.querySelector('fauve-harness-guide')!;
  expect(guide.textContent).toContain('Enable for Coder');
  expect(guide.textContent).toContain('Optional');
  expect(api.put).not.toHaveBeenCalled();
  guide.querySelector('button')!.click();
  await fixture.whenStable();
  expect(api.put).toHaveBeenCalledWith('/v1/coder', { revision: 'a', useHarness: true });
});

it('shows the installed edition and checks, updates and opts out independently of enabling Coder', async () => {
  const { fixture, component, data, api } = await setup();
  const commit = 'a'.repeat(40);
  data.harnessUpdate = {
    source: 'bundled',
    version: '0.9.0',
    auto: true,
    checking: false,
    failed: false,
  };
  await component.reload();
  fixture.detectChanges();
  const guide: HTMLElement = fixture.nativeElement.querySelector('fauve-harness-guide');
  const button = (label: string) =>
    Array.from(guide.querySelectorAll('button')).find((b) => b.textContent.trim() === label)!;
  expect(guide.textContent).toContain('v0.9.0');
  const checkbox = guide.querySelector('input')!;
  expect(checkbox.checked).toBe(true);
  api.put.mockResolvedValueOnce({
    ...data,
    revision: 'b',
    harnessUpdate: { ...data.harnessUpdate, auto: false },
  });
  checkbox.click();
  await fixture.whenStable();
  expect(api.put).toHaveBeenCalledWith('/v1/coder', { revision: 'a', autoUpdateHarness: false });
  expect(checkbox.checked).toBe(false);
  api.put.mockResolvedValueOnce({
    ...data,
    revision: 'c',
    harnessUpdate: { ...data.harnessUpdate, auto: false, available: { version: '0.9.1', commit } },
  });
  button('Check for updates').click();
  await fixture.whenStable();
  expect(api.put).toHaveBeenLastCalledWith('/v1/coder', { revision: 'b', checkHarness: true });
  expect(guide.textContent).toContain('v0.9.1');
  button('Update now').click();
  await fixture.whenStable();
  expect(api.put).toHaveBeenLastCalledWith('/v1/coder', { revision: 'c', installHarness: commit });
  expect(component.data()?.useHarness).toBe(false);
});
