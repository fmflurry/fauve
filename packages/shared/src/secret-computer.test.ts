import { describe, expect, it } from 'vitest';
import { parseUiSpec, uiSecretComputer, uiSecretHosts } from './ui-spec.js';
import {
  mergedSecretComputers,
  parseGolemSecretRequest,
  parseSaveSecretRequest,
  parseSecretView,
  secretComputer,
  secretComputers,
} from './secrets.js';

const mini = '11111111-1111-4111-8111-111111111111';
const book = '22222222-2222-4222-8222-222222222222';

const spec = (input: Record<string, unknown>) =>
  parseUiSpec(JSON.stringify({ ui: [{ type: 'text', text: 'Unlock' }, input] }));

describe('a secret input bound to a computer', () => {
  it('keeps a computer id, lowercased, instead of a host', () => {
    const parsed = spec({
      type: 'input',
      bind: 'password',
      secret: 'MAC_PASSWORD',
      computer: mini.toUpperCase(),
    });
    const node = parsed?.nodes[1];
    expect(node?.props).toEqual({ bind: 'password', secret: 'MAC_PASSWORD', computer: mini });
    expect(node && uiSecretComputer(node)).toBe(mini);
    expect(node && uiSecretHosts(node)).toBeNull();
  });

  it('leaves out an input with a bad computer, or with a host and a computer', () => {
    for (const computer of ['Mac mini', 'not-a-uuid', 42, [mini]]) {
      const parsed = spec({ type: 'input', secret: 'MAC_PASSWORD', computer });
      expect(parsed?.nodes.length, String(computer)).toBe(1);
    }
    const both = spec({
      type: 'input',
      secret: 'MAC_PASSWORD',
      computer: mini,
      host: 'example.com',
    });
    expect(both?.nodes.length).toBe(1);
  });

  it('drops a computer from a plain input', () => {
    const parsed = spec({ type: 'input', bind: 'note', computer: mini });
    expect(parsed?.nodes[1]?.props).toEqual({ bind: 'note' });
  });

  it('keeps a host-bound secret input unchanged', () => {
    const parsed = spec({ type: 'input', secret: 'SITE_PASSWORD', host: 'app.example.com' });
    expect(parsed?.nodes[1]?.props).toEqual({
      secret: 'SITE_PASSWORD',
      host: ['app.example.com'],
    });
    const node = parsed?.nodes[1];
    expect(node && uiSecretComputer(node)).toBeNull();
  });
});

describe('the computer binding schemas', () => {
  it('reads computer ids', () => {
    expect(secretComputer(` ${mini.toUpperCase()} `)).toBe(mini);
    expect(secretComputer('mac')).toBeNull();
    expect(secretComputers([mini, mini, book])).toEqual([mini, book]);
    expect(secretComputers([mini, 'x'])).toBeNull();
    expect(secretComputers([])).toBeNull();
  });

  it('merges computers, the newest kept', () => {
    const many = [
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444',
      '55555555-5555-4555-8555-555555555555',
      book,
    ];
    expect(mergedSecretComputers([book], [mini])).toEqual([book, mini]);
    expect(mergedSecretComputers(many, [mini])).toEqual([...many.slice(1), mini]);
  });

  it('takes a computer or hosts from a golem, never both', () => {
    expect(parseGolemSecretRequest({ value: 'pw-1234', computer: mini }).success).toBe(true);
    expect(parseGolemSecretRequest({ value: 'pw-1234', computer: 'mac' }).success).toBe(false);
    expect(
      parseGolemSecretRequest({ value: 'pw-1234', computer: mini, hosts: ['example.com'] }).success,
    ).toBe(false);
    expect(parseGolemSecretRequest({ value: 'pw-1234', hosts: ['example.com'] }).success).toBe(
      true,
    );
  });

  it('lets the owner set or clear the computers, and shows them', () => {
    expect(parseSaveSecretRequest({ computers: [] }).success).toBe(true);
    expect(parseSaveSecretRequest({ computers: [mini] }).success).toBe(true);
    expect(parseSaveSecretRequest({ computers: ['mac'] }).success).toBe(false);
    const view = {
      name: 'MAC_PASSWORD',
      allGolems: false,
      botIds: [],
      updatedAt: '2026-12-06T10:00:00.000Z',
      origin: 'form',
      hosts: [],
      computers: [mini],
    };
    expect(parseSecretView(view).success).toBe(true);
    const { computers: _computers, ...older } = view;
    expect(parseSecretView(older).success).toBe(true);
  });
});
