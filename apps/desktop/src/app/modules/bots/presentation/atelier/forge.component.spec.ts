import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { it, expect, vi } from 'vitest';
import { BotsFacade } from '../../application/facades/bots.facade';
import { Forge } from './forge.component';

function openForge() {
  const create = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: BotsFacade, useValue: { createFromTemplate: create, agents: signal([]) } },
    ],
  });
  const fixture = TestBed.createComponent(Forge);
  const dialog = (fixture.nativeElement as HTMLElement).querySelector('dialog')!;
  dialog.showModal = vi.fn();
  fixture.detectChanges();
  const vm = fixture.componentInstance;
  vm.name.set(' Nova ');
  return { fixture, vm, create };
}
it('applies the selected appearance, engine and explicit keys only once', () => {
  const { vm, create } = openForge();
  vm.finish.set(vm.finishes[1]!);
  vm.agent.set('claude');
  vm.toggle('board');
  vm.create();
  vm.create();
  expect(create).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledWith(
    'Nova',
    undefined,
    { appearance: vm.finish()[1], agent: 'claude', capabilities: ['bots', 'board'] },
    expect.any(Function),
  );
  expect(vm.born()).toBe(false);
  create.mock.calls[0]![3](null);
  expect(vm.born()).toBe(true);
});
it('preserves the draft for retries but never duplicates a golem after a failed patch', () => {
  const { vm, create } = openForge();
  vm.create();
  create.mock.calls[0]![3]('Could not create', false);
  expect(vm.name().trim()).toBe('Nova');
  vm.create();
  create.mock.calls[1]![3]('Could not update', true);
  vm.create();
  expect(create).toHaveBeenCalledTimes(2);
  expect(vm.born()).toBe(false);
  expect(vm.error()).toContain('Agent created');
});
