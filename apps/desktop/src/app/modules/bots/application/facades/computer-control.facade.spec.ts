import { TestBed } from '@angular/core/testing';
import type { ComputerControl } from '@fauve/shared';
import { Subject, type Observable } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { ComputerControlFacade } from '@/modules/bots/application/facades/computer-control.facade';
import { ComputerControlUseCase } from '@/modules/bots/application/use-cases/computer-control.use-case';

const active: ComputerControl = {
  computer: { id: 'mac-1', name: 'MacBook' },
  active: true,
  stopped: false,
};
const stopped: ComputerControl = { ...active, active: false, stopped: true };

class FakeControl {
  reads: string[] = [];
  stops: string[] = [];
  readReplies: Subject<ComputerControl>[] = [];
  stopReplies: Subject<ComputerControl>[] = [];
  read(botId: string): Observable<ComputerControl> {
    this.reads.push(botId);
    const reply = new Subject<ComputerControl>();
    this.readReplies.push(reply);
    return reply;
  }
  stop(botId: string): Observable<ComputerControl> {
    this.stops.push(botId);
    const reply = new Subject<ComputerControl>();
    this.stopReplies.push(reply);
    return reply;
  }
}

function setup() {
  const useCase = new FakeControl();
  TestBed.configureTestingModule({
    providers: [ComputerControlFacade, { provide: ComputerControlUseCase, useValue: useCase }],
  });
  return { facade: TestBed.inject(ComputerControlFacade), useCase };
}

describe('ComputerControlFacade', () => {
  it('shows a red stop for a golem in control and a quiet line once stopped', () => {
    const { facade } = setup();
    expect(facade.banners(['a', 'b'])).toEqual([]);
    facade.apply('b', active);
    expect(facade.banners(['a', 'b'])).toEqual([
      { botId: 'b', computerName: 'MacBook', stopped: false, stop: null },
    ]);
    facade.apply('b', stopped);
    expect(facade.banners(['b'])).toEqual([
      { botId: 'b', computerName: 'MacBook', stopped: true, stop: null },
    ]);
    facade.apply('b', { computer: null, active: false, stopped: false });
    expect(facade.banners(['b'])).toEqual([]);
  });

  it('stops at once, with no dialog, and keeps a second press from sending again', () => {
    const { facade, useCase } = setup();
    facade.apply('a', active);
    facade.stop('a');
    facade.stop('a');
    expect(useCase.stops).toEqual(['a']);
    expect(facade.banners(['a'])[0]?.stop).toBe('stopping');
    useCase.stopReplies[0]?.next(stopped);
    expect(facade.banners(['a'])[0]).toMatchObject({ stopped: true, stop: null });
  });

  it('says why a stop failed and keeps the button', () => {
    const { facade, useCase } = setup();
    facade.apply('a', active);
    facade.stop('a');
    useCase.stopReplies[0]?.error(new Error('Gateway unavailable'));
    expect(facade.banners(['a'])[0]).toMatchObject({ stopped: false, stop: 'Gateway unavailable' });
    facade.stop('a');
    expect(useCase.stops).toEqual(['a', 'a']);
    expect(facade.banners(['a'])[0]?.stop).toBe('stopping');
  });

  it('reads a golem no stream named yet, and never overwrites what a stream said', () => {
    const { facade, useCase } = setup();
    facade.load('a');
    useCase.readReplies[0]?.next(active);
    expect(facade.control('a')).toEqual(active);
    facade.load('b');
    facade.apply('b', stopped);
    useCase.readReplies[1]?.next(active);
    expect(facade.control('b')).toEqual(stopped);
  });
});
