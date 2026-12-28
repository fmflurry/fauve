import { Injectable, effect, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from 'flurryx';
import { describe, expect, it } from 'vitest';
import { Untracked } from '@/modules/bots/application/store/untracked';

interface CountStoreConfig {
  COUNT: number;
}

const CountStore = Store.for<CountStoreConfig>().build();

@Injectable()
class Counter {
  readonly store = inject(CountStore);
  writes = 0;

  @Untracked()
  reset(): void {
    this.writes += 1;
    if (this.writes < 5) {
      this.store.clear('COUNT');
    }
  }
}

describe('Untracked', () => {
  it('lets an effect write a store without depending on what it wrote', () => {
    TestBed.configureTestingModule({ providers: [Counter] });
    const counter = TestBed.inject(Counter);
    TestBed.runInInjectionContext(() => effect(() => counter.reset()));

    TestBed.tick();
    counter.store.update('COUNT', { data: 2 });
    TestBed.tick();

    expect(counter.writes).toBe(1);
  });
});
