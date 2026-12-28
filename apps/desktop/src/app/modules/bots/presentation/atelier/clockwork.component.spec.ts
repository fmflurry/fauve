import { TestBed } from '@angular/core/testing';
import { it, expect } from 'vitest';
import { Clockwork, readClock } from './clockwork.component';

it('keeps complex cron schedules in the text editor and distinguishes midnight from hourly', () => {
  for (const value of ['*/15 * * * *', '0 8 1 * *', '60 1 * * *', '0 24 * * *', '19 8 * * 7'])
    expect(readClock(value)).toBeNull();
  expect(readClock('0 * * * *')?.hour).toBeNull();
  expect(readClock('0 0 * * *')?.time).toBe('00:00');
});
it('changes time and weekdays together and retains at least one active day', () => {
  const fixture = TestBed.createComponent(Clockwork);
  fixture.componentRef.setInput('schedule', '0 8 * * 1-5');
  fixture.detectChanges();
  const vm = fixture.componentInstance;
  vm.changeTime('16:05');
  expect(vm.schedule()).toBe('5 16 * * 1,2,3,4,5');
  for (const day of [1, 2, 3, 4, 5]) vm.toggle(day);
  expect(vm.schedule()).toBe('5 16 * * 5');
  vm.changeTime('');
  expect(vm.schedule()).toBe('5 16 * * 5');
});
