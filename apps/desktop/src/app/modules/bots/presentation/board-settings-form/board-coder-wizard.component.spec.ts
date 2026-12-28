import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BoardCoderDefaults, CoderSnapshot } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { BoardCoderWizard } from '@/modules/bots/presentation/board-settings-form/board-coder-wizard.component';

const mini = { target: 'mini', binding: 'a'.repeat(64) };

async function render(initial?: BoardCoderDefaults, harness = true) {
  const data: CoderSnapshot = {
    self: 'gateway',
    revision: '1',
    harness,
    useHarness: false,
    machines: [
      {
        id: 'gateway',
        name: 'Mac mini',
        online: true,
        location: 'gateway',
        agents: [{ id: 'codex', label: 'Codex', models: [], state: 'ready' }],
      },
    ],
    targets: [
      {
        id: mini.target,
        binding: mini.binding,
        machineId: 'gateway',
        directory: '/projects/shop',
        project: 'Shop',
        agent: 'codex',
        available: true,
        busy: false,
        managed: false,
      },
    ],
  };
  TestBed.configureTestingModule({
    imports: [BoardCoderWizard],
    providers: [
      { provide: GatewayEndpoint, useValue: { get: async () => data } },
      {
        provide: GatewayConnection,
        useValue: { activeId: signal('server'), mode: signal('client') },
      },
    ],
  });
  const fixture = TestBed.createComponent(BoardCoderWizard);
  fixture.componentRef.setInput('name', 'Shop');
  if (initial) fixture.componentRef.setInput('initial', initial);
  const applied: (BoardCoderDefaults | null)[] = [];
  fixture.componentInstance.applied.subscribe((value) => applied.push(value));
  const root = fixture.nativeElement as HTMLElement;
  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }
  function box(label: string) {
    return [...root.querySelectorAll('label')]
      .find((entry) => entry.textContent?.trim() === label)
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  }
  async function toggle(label: string) {
    box(label)!.click();
    await settle();
  }
  async function instructions(label: string) {
    const option = [...root.querySelectorAll('option')].find(
      (entry) => entry.textContent?.trim() === label,
    )!;
    option.selected = true;
    option.closest('select')!.dispatchEvent(new Event('change'));
    await settle();
  }
  async function submit() {
    root.querySelector<HTMLButtonElement>('footer .primary')!.click();
    await settle();
    return JSON.parse(JSON.stringify(applied.at(-1)));
  }
  await settle();
  await settle();
  return { fixture, box, toggle, instructions, submit };
}

function described(control: HTMLInputElement) {
  const id = control.getAttribute('aria-describedby');
  return id && control.closest('dialog')!.querySelector('#' + id)?.textContent;
}

describe('BoardCoderWizard', () => {
  it('ships every card with Harness Manifesto once the owner ticks it', async () => {
    const { box, toggle, submit } = await render(mini);
    expect(box('Ship every card')?.checked).toBe(false);
    await toggle('Ship every card');
    expect(await submit()).toEqual({ ...mini, ship: true, useHarness: true });
  });

  it('keeps the standard instructions the owner chose', async () => {
    const { toggle, submit } = await render({ ...mini, useHarness: false });
    await toggle('Ship every card');
    expect(await submit()).toEqual({ ...mini, ship: true, useHarness: false });
  });

  it('leaves the instructions alone when Harness Manifesto is not installed', async () => {
    const { toggle, submit } = await render(mini, false);
    await toggle('Ship every card');
    expect(await submit()).toEqual({ ...mini, ship: true });
  });

  it('stops shipping and keeps the other choices', async () => {
    const { box, toggle, submit } = await render({ ...mini, ship: true, useHarness: true });
    expect(box('Ship every card')?.checked).toBe(true);
    await toggle('Ship every card');
    expect(await submit()).toEqual({ ...mini, useHarness: true });
  });

  it('takes back the Harness Manifesto it selected when the owner changes their mind', async () => {
    const { toggle, submit } = await render(mini);
    await toggle('Ship every card');
    await toggle('Ship every card');
    expect(await submit()).toEqual(mini);
  });

  it('keeps Harness Manifesto once the owner selects it by hand', async () => {
    const { toggle, instructions, submit } = await render(mini);
    await toggle('Ship every card');
    await instructions('Standard');
    await instructions('Harness Manifesto');
    await toggle('Ship every card');
    expect(await submit()).toEqual({ ...mini, useHarness: true });
  });

  it('says that shipping selects Harness Manifesto', async () => {
    const { box } = await render(mini);
    expect(described(box('Ship every card')!)).toContain('selects Harness Manifesto');
  });

  it('offers auto-run for a new board only', async () => {
    const created = await render();
    expect(created.fixture.componentInstance.autoRun()).toBe(false);
    await created.toggle('Auto-run waves');
    expect(created.fixture.componentInstance.autoRun()).toBe(true);
    TestBed.resetTestingModule();
    expect((await render(mini)).box('Auto-run waves')).toBeUndefined();
  });
});
