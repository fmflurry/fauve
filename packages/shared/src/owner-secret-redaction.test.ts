import { describe, expect, it } from 'vitest';
import { redactSecretValues } from './secrets.js';
import { parseUiSpec } from './ui-spec.js';

describe('redactSecretValues (ADR 0240)', () => {
  const vault = new Map([
    ['AMAZON_EMAIL', 'owner@example.fr'],
    ['AMAZON_PASSWORD', 'hunter2-Amazon!'],
  ]);

  it('replaces both values of the incident message with their references', () => {
    const out = redactSecretValues('Saved owner@example.fr and hunter2-Amazon!', vault);
    expect(out.text).toBe('Saved {{secrets.AMAZON_EMAIL}} and {{secrets.AMAZON_PASSWORD}}');
    expect(out.names).toEqual(['AMAZON_EMAIL', 'AMAZON_PASSWORD']);
  });

  it('leaves a message that already holds only references unchanged', () => {
    const text = 'Saved {{secrets.AMAZON_EMAIL}} and {{secrets.AMAZON_PASSWORD}}';
    expect(redactSecretValues(text, vault)).toEqual({ text, names: [] });
  });

  it('replaces every occurrence, the longest value first, and regex characters literally', () => {
    const values = new Map([
      ['SHORT', 'pa$$'],
      ['LONG', 'pa$$word(1)'],
    ]);
    expect(redactSecretValues('pa$$word(1) then pa$$ then pa$$word(1)', values).text).toBe(
      '{{secrets.LONG}} then {{secrets.SHORT}} then {{secrets.LONG}}',
    );
  });

  it('never looks inside a reference, even one a value is part of', () => {
    const values = new Map([['WORD', 'secrets']]);
    expect(redactSecretValues('{{secrets.AMAZON_EMAIL}} secrets', values).text).toBe(
      '{{secrets.AMAZON_EMAIL}} {{secrets.WORD}}',
    );
  });

  it('skips values shorter than four characters and an empty vault', () => {
    expect(redactSecretValues('pin 123', new Map([['PIN', '123']])).text).toBe('pin 123');
    expect(redactSecretValues('anything', new Map()).text).toBe('anything');
  });

  it('only exact values: an encoded form is ordinary text in a message', () => {
    const out = redactSecretValues('owner%40example.fr', vault);
    expect(out.text).toBe('owner%40example.fr');
  });
});

describe('a password field the golem forgot to name (ADR 0240)', () => {
  const spec = (input: Record<string, unknown>) =>
    parseUiSpec(JSON.stringify({ ui: [{ type: 'text', text: 'Sign in' }, input] }));

  it('leaves out a plain input whose kind is password', () => {
    expect(
      spec({ type: 'input', bind: 'password', kind: 'password' })?.nodes.map((n) => n.type),
    ).toEqual(['text']);
  });

  it('keeps a named password input', () => {
    const node = spec({ type: 'input', bind: 'p', secret: 'SITE_PASSWORD', kind: 'password' })
      ?.nodes[1];
    expect(node?.props['secret']).toBe('SITE_PASSWORD');
  });
});
