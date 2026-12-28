import { describe, expect, it } from 'vitest';
import { notifies } from './notifications.js';

describe('notifies', () => {
  it('lets every reply and every call for attention through at the full level', () => {
    expect(notifies('full', { kind: 'reply', asked: false })).toBe(true);
    expect(notifies('full', { kind: 'reply', asked: true })).toBe(true);
    expect(notifies('full', { kind: 'attention' })).toBe(true);
  });

  it('lets a sparse golem decide on its replies, and still calls the owner for attention', () => {
    expect(notifies('sparse', { kind: 'reply', asked: false })).toBe(false);
    expect(notifies('sparse', { kind: 'reply', asked: true })).toBe(true);
    expect(notifies('sparse', { kind: 'attention' })).toBe(true);
  });

  it('never notifies at the none level', () => {
    expect(notifies('none', { kind: 'reply', asked: true })).toBe(false);
    expect(notifies('none', { kind: 'attention' })).toBe(false);
  });
});
