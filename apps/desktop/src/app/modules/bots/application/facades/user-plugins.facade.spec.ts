import { TestBed } from '@angular/core/testing';
import type { PluginCommand, UserPlugin } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';
import { PluginChanges } from '@/modules/bots/application/services/plugin-changes';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { UserPluginsPort } from '@/modules/bots/core/ports/user-plugins.port';

const at = (revision: string) => [{ revision, enabled: true }] as unknown as UserPlugin[];
const command = { type: 'template', pluginId: 'sport' } as unknown as PluginCommand;

/** Each request waits for the test to answer it, in the order the test picks. */
class FakePlugins {
  readonly requests: {
    readonly change?: PluginCommand;
    readonly answer: (list: UserPlugin[]) => void;
    readonly refuse: (error: Error) => void;
  }[] = [];
  installed(change?: PluginCommand): Promise<UserPlugin[]> {
    return new Promise((answer, refuse) => this.requests.push({ change, answer, refuse }));
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

async function setup() {
  const port = new FakePlugins();
  TestBed.configureTestingModule({
    providers: [
      UserPluginsFacade,
      { provide: UserPluginsPort, useValue: port },
      {
        provide: GatewayUrlPort,
        useValue: { current: () => 'http://gateway', token: () => '', prepare: async () => {} },
      },
    ],
  });
  const facade = TestBed.inject(UserPluginsFacade);
  TestBed.tick();
  await settle();
  expect(facade.loading()).toBe(true);
  port.requests[0]!.answer(at('one'));
  await settle();
  expect(facade.loading()).toBe(false);
  return { facade, port, revision: () => facade.installed()[0]?.revision };
}

describe('UserPluginsFacade', () => {
  it('holds the result of a change before the plugin can be used again', async () => {
    const { facade, port, revision } = await setup();
    const saved = facade.change(command);
    // The gateway tells every client about the change before it answers the one that made it.
    TestBed.inject(PluginChanges).next();
    port.requests[1]!.answer(at('two'));
    expect(await saved).toBe(true);
    expect(facade.busy()).toBe(false);
    expect(revision()).toBe('two');
  });

  it('drops a read sent before the result of a change, and reads again', async () => {
    const { facade, port, revision } = await setup();
    const saved = facade.change(command);
    TestBed.inject(PluginChanges).next();
    port.requests[1]!.answer(at('two'));
    await saved;
    port.requests[2]!.answer(at('one'));
    await settle();
    expect(facade.loading()).toBe(true);
    expect(revision()).toBe('two');
    port.requests[3]!.answer(at('three'));
    await settle();
    expect(revision()).toBe('three');
    expect(facade.loading()).toBe(false);
  });

  it('reads once per event, and not again after a change nothing crossed', async () => {
    const { facade, port, revision } = await setup();
    const saved = facade.change(command);
    port.requests[1]!.answer(at('two'));
    await saved;
    await settle();
    expect(port.requests).toHaveLength(2);
    expect(revision()).toBe('two');
  });

  it('says why a change was refused, and reads the current plugins', async () => {
    const { facade, port, revision } = await setup();
    const saved = facade.change(command);
    port.requests[1]!.refuse(new Error('Le plugin a changé.'));
    expect(await saved).toBe(false);
    expect(facade.error()).toBe('Le plugin a changé.');
    port.requests[2]!.answer(at('two'));
    await settle();
    expect(revision()).toBe('two');
  });
});
