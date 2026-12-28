import { describe, expect, it } from 'vitest';
import { byteRange } from './byte-range.js';

describe('byteRange', () => {
  it('reads a closed, an open, and a suffix range', () => {
    expect(byteRange('bytes=0-1', 10)).toEqual({ start: 0, end: 1 });
    expect(byteRange('bytes=4-', 10)).toEqual({ start: 4, end: 9 });
    expect(byteRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(byteRange('BYTES=2-5', 10)).toEqual({ start: 2, end: 5 });
  });

  it('clamps an end past the file', () => {
    expect(byteRange('bytes=5-999', 10)).toEqual({ start: 5, end: 9 });
    expect(byteRange('bytes=-999', 10)).toEqual({ start: 0, end: 9 });
  });

  it('refuses a range that starts past the end', () => {
    expect(byteRange('bytes=10-', 10)).toBe('unsatisfiable');
    expect(byteRange('bytes=12-20', 10)).toBe('unsatisfiable');
    expect(byteRange('bytes=-0', 10)).toBe('unsatisfiable');
    expect(byteRange('bytes=0-', 0)).toBe('unsatisfiable');
  });

  it('ignores no header, another unit, several ranges, and a malformed value', () => {
    expect(byteRange(undefined, 10)).toBeNull();
    expect(byteRange('items=0-1', 10)).toBeNull();
    expect(byteRange('bytes=0-1, 4-5', 10)).toBeNull();
    expect(byteRange('bytes=-', 10)).toBeNull();
    expect(byteRange('bytes=5-2', 10)).toBeNull();
    expect(byteRange('bytes=a-b', 10)).toBeNull();
  });
});
