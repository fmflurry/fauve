import { describe, expect, it } from 'vitest';
import { parseInLocal } from './local-route.js';

describe('in local', () => {
  it('matches the exact prefix and keeps the rest', () => {
    expect(parseInLocal('hello')).toBeNull();
    expect(parseInLocal('in locally')).toBeNull();
    expect(parseInLocal('in local')).toEqual({ rest: '' });
    expect(parseInLocal('in local   ping  ')).toEqual({ rest: 'ping' });
    expect(parseInLocal('in local /do write_file notes/a.txt hi')).toEqual({
      rest: '/do write_file notes/a.txt hi',
    });
  });
});
