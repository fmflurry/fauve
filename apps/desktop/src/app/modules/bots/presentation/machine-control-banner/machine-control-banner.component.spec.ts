import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ComputerControl } from '@fauve/shared';
import { Subject, type Observable } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ComputerControlFacade } from '@/modules/bots/application/facades/computer-control.facade';
import { ComputerControlUseCase } from '@/modules/bots/application/use-cases/computer-control.use-case';
import { MachineControlBanner } from '@/modules/bots/presentation/machine-control-banner/machine-control-banner.component';

const active: ComputerControl = {
  computer: { id: 'mac-1', name: 'Mac mini' },
  active: true,
  stopped: false,
};

class FakeControl {
  reads: string[] = [];
  stops: string[] = [];
  stopReply = new Subject<ComputerControl>();
  read(botId: string): Observable<ComputerControl> {
    this.reads.push(botId);
    return new Subject<ComputerControl>();
  }
  stop(botId: string): Observable<ComputerControl> {
    this.stops.push(botId);
    return this.stopReply;
  }
}

function render(botIds: string[]) {
  const useCase = new FakeControl();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: BotsFacade,
        useValue: {
          bots: signal([
            { id: 'a', name: 'Nimbus' },
            { id: 'b', name: 'Atlas' },
          ]),
        },
      },
    ],
  });
  TestBed.overrideComponent(MachineControlBanner, {
    set: {
      providers: [ComputerControlFacade, { provide: ComputerControlUseCase, useValue: useCase }],
    },
  });
  const fixture = TestBed.createComponent(MachineControlBanner);
  const facade = fixture.debugElement.injector.get(ComputerControlFacade);
  fixture.componentRef.setInput('botIds', botIds);
  fixture.detectChanges();
  return { fixture, facade, useCase, host: fixture.nativeElement as HTMLElement };
}

describe('MachineControlBanner', () => {
  it('reads its golems, and shows nothing while none drives a computer', () => {
    const { host, useCase } = render(['a', 'b']);
    expect(useCase.reads).toEqual(['a', 'b']);
    expect(host.querySelector('button')).toBeNull();
    expect(host.textContent?.trim()).toBe('');
  });

  it('shows a red Stop machine control with the computer name, one per golem in control', () => {
    const { host, facade, fixture } = render(['a', 'b']);
    facade.apply('b', active);
    fixture.detectChanges();
    const buttons = host.querySelectorAll('button.stop');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toContain('Stop machine control');
    expect(buttons[0]?.textContent).toContain('Atlas controls Mac mini');
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('stops with one click and no dialog, then says it stopped until the next message', () => {
    const { host, facade, fixture, useCase } = render(['a']);
    facade.apply('a', active);
    fixture.detectChanges();
    host.querySelector<HTMLButtonElement>('button.stop')?.click();
    fixture.detectChanges();
    expect(useCase.stops).toEqual(['a']);
    expect(host.querySelector('dialog')).toBeNull();
    const button = host.querySelector<HTMLButtonElement>('button.stop');
    expect(button?.disabled).toBe(true);
    expect(button?.textContent).toContain('Stopping…');
    useCase.stopReply.next({ ...active, active: false, stopped: true });
    fixture.detectChanges();
    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector('.stopped')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      "Machine control stopped on Mac mini. Nimbus can't use it until your next message.",
    );
  });
});
