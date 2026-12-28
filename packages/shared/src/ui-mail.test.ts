import { describe, expect, it } from 'vitest';
import { mailMessageId, mailWebUrl, parseUiSpec, uiMailView } from './ui-spec.js';

const gmailId = 'CAJ8x+Yq=abc_123.def@mail.gmail.com';
const gmailWeb =
  'https://mail.google.com/mail/u/0/#search/rfc822msgid%3ACAJ8x%2BYq%3Dabc_123.def%40mail.gmail.com';

function mailNode(props: Record<string, unknown>): unknown {
  const spec = parseUiSpec(JSON.stringify({ ui: [{ type: 'mail', ...props }] }));
  return spec?.nodes[0] ?? null;
}

describe('mailMessageId (ADR 0259)', () => {
  it('reads an RFC 5322 Message-ID with or without its angle brackets', () => {
    expect(mailMessageId(gmailId)).toBe(gmailId);
    expect(mailMessageId(` <${gmailId}> `)).toBe(gmailId);
    expect(mailMessageId('<AM0PR02MB1234.eurprd02.prod.outlook.com@AM0PR02MB1234>')).toBe(
      'AM0PR02MB1234.eurprd02.prod.outlook.com@AM0PR02MB1234',
    );
    expect(mailMessageId('abc@[127.0.0.1]')).toBe('abc@[127.0.0.1]');
  });

  it('refuses anything that is not one', () => {
    for (const bad of [
      '',
      'no-at-sign',
      'a@b@c',
      '@mail.gmail.com',
      'abc@',
      'a b@example.com',
      'a"b@example.com',
      'a\\b@example.com',
      'a<b@example.com',
      '<<a@example.com>>',
      '-oops@example.com',
      'a@exa mple.com',
      'a\n@example.com',
      'javascript:alert(1)@x',
      'a@[b\\c]',
      `${'a'.repeat(201)}@example.com`,
      42,
      null,
    ]) {
      expect(mailMessageId(bad), String(bad)).toBe(null);
    }
  });
});

describe('mailWebUrl', () => {
  it('keeps an https link only', () => {
    expect(mailWebUrl(gmailWeb)).toBe(gmailWeb);
    for (const bad of [
      'http://mail.google.com/',
      'mailto:a@example.com',
      'javascript:alert(1)',
      'message://%3Cabc@x%3E',
      'data:text/html,hi',
      'https://user:pass@mail.google.com/',
      'not a url',
      `https://example.com/${'a'.repeat(2000)}`,
      7,
    ]) {
      expect(mailWebUrl(bad), String(bad)).toBe(null);
    }
  });
});

describe('the mail component', () => {
  it('keeps a valid mail button with its checked props', () => {
    expect(
      mailNode({
        label: '📬 Open in my mail app',
        messageId: `<${gmailId}>`,
        webUrl: gmailWeb,
        subject: 'Invoice\nOverdue',
        from: 'Billing <billing@example.com>',
        onclick: 'alert(1)',
      }),
    ).toEqual({
      type: 'mail',
      props: {
        label: '📬 Open in my mail app',
        messageId: gmailId,
        webUrl: gmailWeb,
        subject: 'Invoice Overdue',
        from: 'Billing <billing@example.com>',
      },
      children: [],
    });
  });

  it('gives a default label and works with one of the id or the link', () => {
    expect(uiMailView({ messageId: gmailId })).toEqual({
      label: 'Open in my mail app',
      messageId: gmailId,
      webUrl: null,
      subject: '',
      from: '',
    });
    expect(uiMailView({ webUrl: gmailWeb })?.webUrl).toBe(gmailWeb);
  });

  it('leaves out a button with a bad id, a bad link, no target, or an expression object', () => {
    expect(mailNode({ messageId: 'nope', webUrl: gmailWeb })).toBe(null);
    expect(mailNode({ messageId: gmailId, webUrl: 'javascript:alert(1)' })).toBe(null);
    expect(mailNode({ messageId: gmailId, webUrl: 'mailto:a@example.com' })).toBe(null);
    expect(mailNode({ label: 'Open' })).toBe(null);
    expect(mailNode({ messageId: gmailId, subject: { a: 1 } })).toBe(null);
    expect(mailNode({ messageId: ['x@y'] })).toBe(null);
  });
});
