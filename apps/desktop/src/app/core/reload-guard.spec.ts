import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ReloadGuard } from '@/core/reload-guard';

describe('ReloadGuard', () => {
  it('is busy while any part holds it, and free once every part let go', () => {
    const guard = TestBed.inject(ReloadGuard);
    expect(guard.busy()).toBe(false);
    guard.hold('composer', true);
    guard.hold('sending', true);
    guard.hold('composer', false);
    expect(guard.busy()).toBe(true);
    guard.hold('sending', false);
    expect(guard.busy()).toBe(false);
  });

  it('counts each part once, however often it says so', () => {
    const guard = TestBed.inject(ReloadGuard);
    guard.hold('composer', true);
    guard.hold('composer', true);
    guard.hold('composer', false);
    expect(guard.busy()).toBe(false);
  });
});
