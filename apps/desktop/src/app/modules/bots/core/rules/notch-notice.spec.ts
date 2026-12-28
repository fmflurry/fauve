import type { Approval } from '@fauve/shared';
import type { Bot, ChatMessage } from '@/modules/bots/core/models/bot.model';
import {
  attentionNotifies,
  notchNotice,
  notchTextMax,
  parseNotchNotice,
  parseNotchReply,
} from '@/modules/bots/core/rules/notch-notice';

const bot: Bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Bug Fixer',
  createdAt: '2026-11-03T21:00:00.000Z',
  pinned: false,
  group: null,
  description: null,
  lastMessage: null,
  unread: false,
  appearance: null,
  agent: null,
  model: null,
  effort: null,
  notificationLevel: 'full',
  notificationGuidance: null,
  providerFallback: null,
  providerFallbacks: null,
  orchestration: null,
  contextCompactAt: null,
  contextAutoCompact: true,
  capabilities: ['bots'],
  lastMessageAt: null,
  position: 0,
};

const reply: ChatMessage = {
  id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  botId: bot.id,
  role: 'assistant',
  content: '## Fixed\n\nThe **flaky** test   now `waits` for the port.',
  createdAt: '2026-11-03T21:06:01.000Z',
  sourceDeviceId: null,
  screenshotId: null,
};

const approval: Approval = {
  id: 'cccccccc-dddd-4eee-8fff-111111111111',
  botId: bot.id,
  action: 'write_file',
  riskLevel: 'high',
  argsSummary: 'write_file notes/hello.txt (5 bytes)',
  status: 'pending',
  createdAt: '2026-11-03T21:06:00.000Z',
  expiresAt: '2026-11-03T21:07:00.000Z',
  decidedAt: null,
};

describe('notchNotice', () => {
  it('names the golem and shows its reply as plain text', () => {
    expect(notchNotice(bot, { kind: 'reply', botId: bot.id, message: reply })).toEqual({
      botId: bot.id,
      name: 'Bug Fixer',
      appearance: null,
      kind: 'reply',
      text: 'Fixed\n\nThe flaky test now waits for the port.',
    });
  });

  it('keeps a list on its own lines, with bullets for its markers', () => {
    const list = {
      ...reply,
      content:
        "C'est nettoyé :\n- **Focusrite** — Black Friday\n* Carrefour\n  + Docker\n\n\n\nFin.",
    };
    expect(notchNotice(bot, { kind: 'reply', botId: bot.id, message: list }).text).toBe(
      "C'est nettoyé :\n• Focusrite — Black Friday\n• Carrefour\n• Docker\n\nFin.",
    );
  });

  it('shows the label of a link and drops its address', () => {
    const linked = { ...reply, content: 'See [the PR](https://example.com/pr/1) now.' };
    expect(notchNotice(bot, { kind: 'reply', botId: bot.id, message: linked }).text).toBe(
      'See the PR now.',
    );
  });

  it('drops a code fence and keeps the code', () => {
    const fenced = { ...reply, content: 'Run:\n```sh\npnpm test\n```\n~~~\nls\n~~~' };
    expect(notchNotice(bot, { kind: 'reply', botId: bot.id, message: fenced }).text).toBe(
      'Run:\npnpm test\nls',
    );
  });

  it('names an interactive answer instead of showing its JSON', () => {
    const built = {
      ...reply,
      content: 'Done.\n```fauve-ui\n{"title": "Budget", "ui": [{"type": "divider"}]}\n```',
    };
    expect(notchNotice(bot, { kind: 'reply', botId: bot.id, message: built }).text).toBe(
      'Done.\n[Interactive: Budget]',
    );
  });

  it('reads Windows line ends, quoted lists, images, and rules', () => {
    const mixed = {
      ...reply,
      content: 'Done\r\n> - quoted item\r\n* * *\r\n> ---\r\n- - -\r\n![shot](x.png) attached',
    };
    expect(notchNotice(bot, { kind: 'reply', botId: bot.id, message: mixed }).text).toBe(
      'Done\n• quoted item\nshot attached',
    );
  });

  it('reads a long run of brackets quickly', () => {
    const brackets = { ...reply, content: '['.repeat(100_000) };
    const started = performance.now();
    notchNotice(bot, { kind: 'reply', botId: bot.id, message: brackets });
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('shows no half link and ends with an ellipsis when a long reply is cut', () => {
    const links = Array.from(
      { length: 30 },
      (_, index) => `- [doc ${index}](https://example.com/${'x'.repeat(120)})`,
    );
    const long = { ...reply, content: [...links, 'LAST LINE'].join('\n') };
    const text = notchNotice(bot, { kind: 'reply', botId: bot.id, message: long }).text;
    expect(text).not.toContain('](');
    expect(text).not.toContain('LAST LINE');
    expect(text.endsWith('…')).toBe(true);
    expect(text.startsWith('• doc 0\n• doc 1\n')).toBe(true);
  });

  it('shows what an approval card asks for', () => {
    expect(notchNotice(bot, { kind: 'approval', botId: bot.id, approval }).text).toBe(
      'write_file notes/hello.txt (5 bytes)',
    );
  });

  it('cuts a long reply at the cap with an ellipsis', () => {
    const long = { ...reply, content: 'a'.repeat(notchTextMax + 20) };
    const text = notchNotice(bot, { kind: 'reply', botId: bot.id, message: long }).text;
    expect(Array.from(text)).toHaveLength(notchTextMax + 1);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('parseNotchNotice', () => {
  const notice = notchNotice(bot, { kind: 'reply', botId: bot.id, message: reply });

  it('reads back the notice the main window sent', () => {
    expect(parseNotchNotice(JSON.parse(JSON.stringify(notice)))).toEqual(notice);
  });

  it('keeps a valid appearance and drops a broken one', () => {
    const appearance = {
      shape: 'round',
      color: '#8a8f98',
      moss: '#5f8f4e',
      eyes: '#7cf7c8',
      sprout: 'leaf',
    };
    expect(parseNotchNotice({ ...notice, appearance })?.appearance).toEqual(appearance);
    expect(parseNotchNotice({ ...notice, appearance: { shape: 'cube' } })?.appearance).toBeNull();
  });

  it('refuses anything that is not a notice', () => {
    expect(parseNotchNotice(null)).toBeNull();
    expect(parseNotchNotice('hi')).toBeNull();
    expect(parseNotchNotice({ ...notice, kind: 'other' })).toBeNull();
    expect(parseNotchNotice({ ...notice, botId: 4 })).toBeNull();
    expect(parseNotchNotice({ ...notice, name: '' })).toBeNull();
    expect(parseNotchNotice({ ...notice, text: 'x'.repeat(notchTextMax + 2) })).toBeNull();
  });
});

describe('parseNotchReply', () => {
  const known = new Set([bot.id]);

  it('takes a trimmed reply to a golem this server has', () => {
    expect(parseNotchReply({ botId: bot.id, text: '  ship it \n' }, known)).toEqual({
      botId: bot.id,
      text: 'ship it',
    });
  });

  it('refuses an unknown golem, a blank text, or a text over the message limit', () => {
    expect(parseNotchReply({ botId: 'someone-else', text: 'hi' }, known)).toBeNull();
    expect(parseNotchReply({ botId: bot.id, text: '   ' }, known)).toBeNull();
    expect(parseNotchReply({ botId: bot.id, text: 'x'.repeat(8001) }, known)).toBeNull();
    expect(parseNotchReply({ botId: bot.id }, known)).toBeNull();
    expect(parseNotchReply(undefined, known)).toBeNull();
  });
});

describe('attentionNotifies', () => {
  const message: ChatMessage = {
    id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
    botId: bot.id,
    role: 'assistant',
    content: 'Done.',
    createdAt: '2026-11-03T21:06:01.000Z',
    sourceDeviceId: null,
    screenshotId: null,
  };

  it('reads a reply with no verdict, from an older gateway or a retry, as one the golem asked for', () => {
    const sparse: Bot = { ...bot, notificationLevel: 'sparse' };
    expect(attentionNotifies(sparse, { kind: 'reply', botId: bot.id, message })).toBe(true);
    expect(
      attentionNotifies(sparse, { kind: 'reply', botId: bot.id, message, notify: false }),
    ).toBe(false);
    expect(
      attentionNotifies(
        { ...bot, notificationLevel: 'none' },
        { kind: 'reply', botId: bot.id, message },
      ),
    ).toBe(false);
  });

  it("trusts the gateway's verdict over a level this window has not caught up with", () => {
    expect(attentionNotifies(bot, { kind: 'reply', botId: bot.id, message, notify: false })).toBe(
      false,
    );
    expect(
      attentionNotifies(
        { ...bot, notificationLevel: 'none' },
        { kind: 'reply', botId: bot.id, message, notify: true },
      ),
    ).toBe(true);
  });
});
