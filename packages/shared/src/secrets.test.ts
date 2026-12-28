import { describe, expect, it } from 'vitest';
import { parseSaveSecretRequest, resolveSecretRefs, secretRefs } from './secrets.js';

const golem = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

describe('secret references', () => {
  it('finds each named secret once, with or without spaces in the braces', () => {
    expect(
      secretRefs('Bearer {{secrets.API_KEY}} {{ secrets.API_KEY }} {{secrets.other}}'),
    ).toEqual(['API_KEY', 'other']);
  });

  it('ignores text that only looks like a reference', () => {
    expect(secretRefs('{{secret.KEY}} {secrets.KEY} {{secrets.1KEY}} {{secrets.}}')).toEqual([]);
  });

  it('replaces every reference with its value', () => {
    const values = new Map([['API_KEY', 'k-123']]);
    expect(resolveSecretRefs('Bearer {{secrets.API_KEY}}/{{ secrets.API_KEY }}', values)).toEqual({
      ok: true,
      value: 'Bearer k-123/k-123',
    });
  });

  it('names the secrets it lacks and gives no value', () => {
    const values = new Map([['A', 'a']]);
    expect(resolveSecretRefs('{{secrets.A}} {{secrets.B}} {{secrets.C}}', values)).toEqual({
      ok: false,
      missing: ['B', 'C'],
    });
  });

  it('keeps a value with a dollar sign as written', () => {
    const values = new Map([['K', "a$&b$1c$'"]]);
    expect(resolveSecretRefs('x {{secrets.K}}', values)).toEqual({
      ok: true,
      value: "x a$&b$1c$'",
    });
  });
});

describe('save secret request', () => {
  it('accepts a value, the every-golem switch, and golem ids', () => {
    expect(
      parseSaveSecretRequest({ value: 'abc\tdef', allGolems: false, botIds: [golem] }).success,
    ).toBe(true);
  });

  it('refuses an empty request, a line break, a control character, a duplicate, and an unknown key', () => {
    expect(parseSaveSecretRequest({}).success).toBe(false);
    expect(parseSaveSecretRequest({ value: 'a\r\nX-Evil: 1' }).success).toBe(false);
    expect(parseSaveSecretRequest({ value: 'a\u0000' }).success).toBe(false);
    expect(parseSaveSecretRequest({ value: '' }).success).toBe(false);
    expect(parseSaveSecretRequest({ botIds: [golem, golem] }).success).toBe(false);
    expect(parseSaveSecretRequest({ value: 'a', name: 'B' }).success).toBe(false);
  });
});
