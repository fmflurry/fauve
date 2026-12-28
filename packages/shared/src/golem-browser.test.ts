import { describe, expect, it } from 'vitest';
import {
  chooseBrowserBackend,
  parseGolemTabAnswer,
  parseGolemTabCommand,
  parseGolemTabEvent,
} from './golem-browser.js';

describe('golem browser backend choice (ADR 0242)', () => {
  it('runs auto on the extension only while one is connected', () => {
    expect(chooseBrowserBackend('auto', true)).toBe('extension');
    expect(chooseBrowserBackend('auto', false)).toBe('playwright');
  });

  it('keeps the owner’s explicit pick whatever is connected', () => {
    expect(chooseBrowserBackend('playwright', true)).toBe('playwright');
    expect(chooseBrowserBackend('extension', false)).toBe('extension');
    expect(chooseBrowserBackend('extension', true)).toBe('extension');
  });
});

describe('golem browser commands', () => {
  it('takes the four steps and close', () => {
    for (const command of [
      { kind: 'open', url: 'https://www.amazon.fr/ax/claim' },
      { kind: 'click', selector: 'text=Continuer', host: 'www.amazon.fr' },
      { kind: 'type', selector: '#ap_email', text: 'a@b.c', host: 'www.amazon.fr', secret: true },
      { kind: 'read', settled: true },
      { kind: 'close' },
    ]) {
      expect(parseGolemTabCommand(command).success).toBe(true);
    }
  });

  it('refuses a non-web address, a missing host, a long selector, and extra keys', () => {
    for (const command of [
      { kind: 'open', url: 'file:///etc/passwd' },
      { kind: 'open', url: 'chrome://settings' },
      { kind: 'click', selector: 'a' },
      { kind: 'click', selector: 'a'.repeat(201), host: 'a.example' },
      { kind: 'click', selector: 'a', host: 'a.example/evil' },
      { kind: 'type', selector: 'a', text: 'x', host: 'a.example' },
      { kind: 'read', settled: true, tabId: '1' },
    ]) {
      expect(parseGolemTabCommand(command).success).toBe(false);
    }
  });

  it('parses an event and both answers', () => {
    expect(
      parseGolemTabEvent({
        type: 'golem.command',
        id: '00000000-0000-4000-8000-000000000001',
        botId: 'b',
        botName: 'Scout',
        command: { kind: 'read', settled: false },
      }).success,
    ).toBe(true);
    expect(
      parseGolemTabAnswer({ ok: true, page: { url: 'https://a/', title: 'A', text: 'x' } }).success,
    ).toBe(true);
    expect(parseGolemTabAnswer({ ok: false, code: 'moved', error: 'moved' }).success).toBe(true);
    expect(parseGolemTabAnswer({ ok: false, code: 'denied', error: 'x' }).success).toBe(false);
  });
});
