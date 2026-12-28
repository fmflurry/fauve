import { describe, expect, it } from 'vitest';
import {
  mailLinks,
  mailTarget,
  mailtoUrl,
  mailUrl,
  messageId,
  messageUrl,
  outlookUrl,
} from './mail-link.js';

const outlookId = 'AM0PR02MB1234ABCD@AM0PR02MB1234.eurprd02.prod.outlook.com';
const webLink =
  'https://outlook.office365.com/owa/?ItemID=AAMkAGI2THVSAAA%3D&exvsurl=1&viewmodel=ReadMessageItem';

describe('mail links', () => {
  it('reads a Message-ID with or without its angle brackets', () => {
    expect(messageId(`<${outlookId}>`)).toBe(outlookId);
    expect(messageId(` ${outlookId} `)).toBe(outlookId);
    expect(messageId('CAB+x=y_z@mail.gmail.com')).toBe('CAB+x=y_z@mail.gmail.com');
    for (const bad of [
      '',
      '<>',
      'no-at-sign',
      '@host',
      'left@',
      'a b@c',
      'a@b@c',
      '<a@b',
      'a<x>@b',
    ]) {
      expect(messageId(bad)).toBe(null);
    }
    expect(messageId(`${'a'.repeat(250)}@b`)).toBe(null);
  });

  it('builds the Apple Mail link of a message, angle brackets encoded', () => {
    const wanted = `message:%3C${outlookId}%3E`;
    expect(messageUrl(`message:<${outlookId}>`)).toBe(wanted);
    expect(messageUrl(`message:%3C${outlookId}%3E`)).toBe(wanted);
    expect(messageUrl(`message://%3c${outlookId}%3e`)).toBe(wanted);
    expect(messageUrl(`MESSAGE:${outlookId}`)).toBe(wanted);
    expect(messageUrl('message:<a+b/c=d?e#f@x.y>')).toBe('message:%3Ca%2Bb%2Fc%3Dd%3Fe%23f@x.y%3E');
    for (const bad of [
      'message:',
      'message:javascript:alert(1)',
      'message:<a b@c>',
      'message:%E0%A4%A',
      'message:<a@b>?x=1',
      `mailto:${outlookId}`,
    ]) {
      expect(messageUrl(bad)).toBe(null);
    }
  });

  it('rebuilds a mailto: link from its addresses and known fields only', () => {
    expect(mailtoUrl('mailto:Ana@Example.com')).toBe('mailto:Ana@example.com');
    expect(mailtoUrl('mailto:a@b.co,c@d.co?subject=Re%3A%20Devis&body=Bonjour%0Ate')).toBe(
      'mailto:a@b.co,c@d.co?subject=Re%3A%20Devis&body=Bonjour%0Ate',
    );
    expect(mailtoUrl('mailto:?to=a@b.co&cc=c@d.co')).toBe('mailto:?to=a@b.co&cc=c@d.co');
    expect(mailtoUrl(`mailto:a@b.co?in-reply-to=%3C${outlookId}%3E`)).toBe(
      `mailto:a@b.co?in-reply-to=${encodeURIComponent(`<${outlookId}>`)}`,
    );
    for (const bad of [
      'mailto:',
      'mailto:javascript:alert(1)',
      'mailto:a@b',
      'mailto:"Ana" <a@b.co>',
      'mailto:a@b.co?attach=/etc/passwd',
      'mailto:a@b.co?cc=nope',
      'mailto:a@b.co?in-reply-to=nope',
      'mailto:a@b.co#x',
      'mailto:a@b.co?subject=%E0%A4%A',
      `mailto:${'a@b.co,'.repeat(21)}`,
      `mailto:a@b.co?body=${'x'.repeat(2000)}`,
      'https://a@b.co',
    ]) {
      expect(mailtoUrl(bad)).toBe(null);
    }
  });

  it('keeps an ms-outlook: link to its route and encoded fields', () => {
    expect(outlookUrl('ms-outlook://')).toBe('ms-outlook://');
    expect(outlookUrl('ms-outlook://emails/new?to=a@b.co&subject=Re: x')).toBe(
      'ms-outlook://emails/new?to=a%40b.co&subject=Re%3A%20x',
    );
    for (const bad of [
      'ms-outlook:emails',
      'ms-outlook://javascript:alert(1)',
      'ms-outlook://emails/../x',
      'ms-outlook://emails?bad name=1',
      'ms-outlook://emails#x',
      'ms-outlook://e mails',
      'ms-outlook://emails?x=%E0%A4%A',
    ]) {
      expect(outlookUrl(bad)).toBe(null);
    }
  });

  it('takes only the three mail schemes', () => {
    expect(mailUrl('mailto:a@b.co')).toBe('mailto:a@b.co');
    expect(mailUrl(`message:${outlookId}`)).toBe(`message:%3C${outlookId}%3E`);
    expect(mailUrl('ms-outlook://emails')).toBe('ms-outlook://emails');
    for (const bad of [
      'https://a.b',
      'tel:112',
      'javascript:alert(1)',
      'data:text/html,x',
      'file:///x',
    ]) {
      expect(mailUrl(bad)).toBe(null);
    }
  });

  it('reads a flagged email from its Message-ID and https web link', () => {
    expect(mailTarget({ messageId: `<${outlookId}>`, webLink })).toEqual({
      messageId: outlookId,
      webLink,
    });
    expect(mailTarget({ messageId: outlookId })).toEqual({ messageId: outlookId, webLink: null });
    expect(mailTarget({ webLink, messageId: 'nope' })).toEqual({ messageId: null, webLink });
    for (const bad of [
      null,
      'text',
      [webLink],
      {},
      { webLink: 'http://outlook.office.com/x' },
      { webLink: 'javascript:alert(1)' },
      { webLink: 'https://user:pw@outlook.office.com/x' },
      { messageId: 'nope', webLink: 7 },
    ]) {
      expect(mailTarget(bad)).toBe(null);
    }
  });

  it('opens the web link first, and Apple Mail on an Apple device', () => {
    const both = { messageId: outlookId, webLink };
    expect(mailLinks(both, 'apple')).toEqual({
      primary: webLink,
      appleMail: `message:%3C${outlookId}%3E`,
    });
    expect(mailLinks(both, 'other')).toEqual({ primary: webLink, appleMail: null });
    const idOnly = { messageId: outlookId, webLink: null };
    expect(mailLinks(idOnly, 'apple')).toEqual({
      primary: `message:%3C${outlookId}%3E`,
      appleMail: null,
    });
    expect(mailLinks(idOnly, 'other')).toEqual({ primary: null, appleMail: null });
  });
});
