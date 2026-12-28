import { describe, expect, it } from 'vitest';
import {
  isUiSecretKind,
  isUiSecretName,
  looksLikeEmail,
  parseUiSpec,
  uiSecretKind,
  uiSecretFields,
  uiSecretHosts,
  uiSecretRef,
} from './ui-spec.js';
import {
  maskedSecret,
  parseGolemSecretRequest,
  redactSecrets,
  secretHosts,
  secretRefs,
  secretVariants,
} from './secrets.js';

const spec = (input: Record<string, unknown>) =>
  parseUiSpec(JSON.stringify({ ui: [{ type: 'text', text: 'Sign in' }, input] }));

describe('secret inputs (ADR 0227)', () => {
  it('keeps an UPPER_SNAKE secret name on an input and drops multiline', () => {
    const parsed = spec({
      type: 'input',
      bind: 'password',
      label: 'Password',
      secret: 'TASKBOARD_PASSWORD',
      multiline: true,
    });
    expect(parsed?.nodes[1]?.props).toEqual({
      bind: 'password',
      label: 'Password',
      secret: 'TASKBOARD_PASSWORD',
    });
    expect(parsed && uiSecretFields(parsed)).toEqual([
      { secret: 'TASKBOARD_PASSWORD', bind: 'password' },
    ]);
    expect(uiSecretRef('TASKBOARD_EMAIL')).toBe('{{secrets.TASKBOARD_EMAIL}}');
  });

  it.each([
    'taskboard_password',
    'TaskBoard',
    '_PASSWORD',
    'PASSWORD_',
    'PASS__WORD',
    '1PASSWORD',
    'PASS-WORD',
    'PASS WORD',
    '',
    'A'.repeat(65),
    'WEBHOOK_SECRET_ABC',
    '{password}',
  ])('leaves out an input whose secret name is %j, never drawing it in clear', (name) => {
    expect(isUiSecretName(name)).toBe(false);
    const parsed = spec({ type: 'input', bind: 'password', label: 'Password', secret: name });
    expect(parsed?.nodes.map((node) => node.type)).toEqual(['text']);
  });

  it('refuses a secret that is not a string, or on another component', () => {
    expect(spec({ type: 'input', bind: 'p', secret: 42 })?.nodes).toHaveLength(1);
    expect(spec({ type: 'input', bind: 'p', secret: ['A'] })?.nodes).toHaveLength(1);
    expect(spec({ type: 'number', bind: 'p', secret: 'PIN' })?.nodes[1]?.props).toEqual({
      bind: 'p',
    });
    expect(isUiSecretName('A'.repeat(64))).toBe(true);
    expect(isUiSecretName('TASKBOARD_EMAIL')).toBe(true);
  });

  it('keeps the host a secret input binds its value to, lowercased, or leaves out a bad one', () => {
    const one = spec({ type: 'input', bind: 'p', secret: 'PW', host: 'App.TaskBoard.example' });
    expect(one?.nodes[1] && uiSecretHosts(one.nodes[1])).toEqual(['app.taskboard.example']);
    const two = spec({
      type: 'input',
      secret: 'PW',
      host: ['taskboard.example', 'app.taskboard.example'],
    });
    expect(two?.nodes[1] && uiSecretHosts(two.nodes[1])).toEqual([
      'taskboard.example',
      'app.taskboard.example',
    ]);
    const none = spec({ type: 'input', secret: 'PW' });
    expect(none?.nodes[1] && uiSecretHosts(none.nodes[1])).toBeNull();
    for (const bad of [
      'https://a.com',
      'a.com:443',
      'a.com/login',
      '',
      [],
      ['a', 'b', 'c', 'd', 'e'],
      7,
    ]) {
      expect(
        spec({ type: 'input', secret: 'PW', host: bad })?.nodes,
        JSON.stringify(bad),
      ).toHaveLength(1);
    }
    expect(spec({ type: 'input', bind: 'p', host: 'a.com' })?.nodes[1]?.props).toEqual({
      bind: 'p',
    });
    expect(secretHosts('A.com')).toEqual(['a.com']);
    expect(secretHosts(['a.com', 'a.com'])).toEqual(['a.com']);
  });

  it('a golem secret request carries only a non-empty value', () => {
    expect(parseGolemSecretRequest({ value: 'hunter22' }).success).toBe(true);
    expect(parseGolemSecretRequest({ value: 'x', hosts: ['a.com'] }).success).toBe(true);
    expect(parseGolemSecretRequest({ value: 'x', hosts: [] }).success).toBe(false);
    expect(parseGolemSecretRequest({ value: 'x', hosts: ['http://a.com'] }).success).toBe(false);
    expect(parseGolemSecretRequest({ value: '' }).success).toBe(false);
    expect(parseGolemSecretRequest({ value: 'a\nb' }).success).toBe(false);
    expect(parseGolemSecretRequest({ value: 'x', allGolems: true }).success).toBe(false);
  });

  it('redacts every vault value with its reference, the longest first', () => {
    const values = new Map([
      ['TASKBOARD_PASSWORD', 'hunter22-long'],
      ['SHORT', 'abc'],
      ['PART', 'hunter22'],
    ]);
    expect(redactSecrets('typed hunter22-long and hunter22 and abc', values)).toBe(
      'typed {{secrets.TASKBOARD_PASSWORD}} and {{secrets.PART}} and abc',
    );
  });

  it('redacts encoded forms of a value: URL-encoded, base64, base64url, and base64 inside more', () => {
    const value = 'p@ss word/+?';
    const values = new Map([['PW', value]]);
    const b64 = (text: string) => Buffer.from(text).toString('base64');
    for (const encoded of [
      encodeURIComponent(value),
      encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, (e) => e.toLowerCase()),
      encodeURIComponent(value).replaceAll('%20', '+'),
      b64(value),
      b64(value).replace(/=+$/, ''),
      Buffer.from(value).toString('base64url'),
    ]) {
      expect(redactSecrets(`echo ${encoded} end`, values), encoded).toBe('echo {{secrets.PW}} end');
    }
    for (const prefix of ['u:', 'us:', 'use:']) {
      const header = b64(`${prefix}${value}`);
      expect(redactSecrets(header, values), prefix).toContain('{{secrets.PW}}');
      expect(header.includes(redactSecrets(header, values))).toBe(false);
    }
    expect(secretVariants('abc')).toEqual([]);
  });

  it('redacts to a masked marker that is not a {{secrets.NAME}} reference when asked', () => {
    const values = new Map([['AMAZON_EMAIL', 'owner@example.com']]);
    const text = redactSecrets('Bonjour owner@example.com', values, maskedSecret);
    expect(text).toBe('Bonjour «secret AMAZON_EMAIL, masked»');
    expect(text).not.toContain('{{');
    expect(secretRefs(text)).toEqual([]);
  });
});

describe('secret input kinds (ADR 0236)', () => {
  const input = (kind: unknown) => ({
    type: 'input',
    bind: 'login',
    label: 'Login',
    secret: 'SITE_LOGIN',
    kind,
  });

  it.each(['password', 'email', 'text'])('keeps kind %j on a secret input', (kind) => {
    const node = spec(input(kind))?.nodes[1];
    expect(node?.props['kind']).toBe(kind);
    expect(node && uiSecretKind(node)).toBe(kind);
    expect(isUiSecretKind(kind)).toBe(true);
  });

  it('defaults to password, masked, when no kind is given', () => {
    const node = spec({ type: 'input', bind: 'p', secret: 'SITE_PASSWORD' })?.nodes[1];
    expect(node?.props).toEqual({ bind: 'p', secret: 'SITE_PASSWORD' });
    expect(node && uiSecretKind(node)).toBe('password');
  });

  it.each(['Email', 'username', 'tel', '', 42, null, ['email'], { kind: 'email' }])(
    'leaves out a secret input whose kind is %j, never guessing whether to mask it',
    (kind) => {
      expect(isUiSecretKind(kind)).toBe(false);
      expect(spec(input(kind))?.nodes.map((node) => node.type)).toEqual(['text']);
    },
  );

  it('drops kind from a plain input, and leaves a chart kind alone', () => {
    expect(spec({ type: 'input', bind: 'q', kind: 'email' })?.nodes[1]?.props).toEqual({
      bind: 'q',
    });
    expect(spec({ type: 'input', bind: 'q', kind: 'nope' })?.nodes[1]?.props).toEqual({
      bind: 'q',
    });
    expect(spec({ type: 'chart', kind: 'line', data: [1, 2] })?.nodes[1]?.props['kind']).toBe(
      'line',
    );
  });

  it.each(['owner@example.com', 'a.b+c@sub.example.co.uk', ' owner@example.fr '])(
    'takes %j as an email',
    (value) => expect(looksLikeEmail(value)).toBe(true),
  );

  it.each([
    'owner.example.com',
    'owner@example',
    'owner@',
    '@example.com',
    'owner@example.',
    'owner@.com',
    'owner@exa mple.com',
    'owner@@example.com',
    '',
  ])('refuses %j as an email', (value) => expect(looksLikeEmail(value)).toBe(false));
});
