import { describe, expect, it } from 'vitest';
import { estimateEffort } from './auto-effort.js';
import {
  definitionQuestion,
  definitionPreview,
  greetingPreview,
  standaloneGreeting,
} from './small-talk.js';
import type { ChatMessage } from '@fauve/shared';

describe('standalone greetings', () => {
  const message: ChatMessage = {
    id: 'message',
    botId: 'bot',
    role: 'user',
    createdAt: '2026-12-21T14:08:23Z',
    content: 'test',
    sourceDeviceId: null,
    screenshotId: null,
  };
  it('excludes follow-ups, spoken messages, files and longer requests', () => {
    expect(standaloneGreeting(message)).toBe(true);
    for (const override of [
      { spoken: true as const },
      { replyToId: 'm' },
      { screenshotId: 's' },
      {
        attachments: [
          { id: 'a', token: 'a'.repeat(32), name: 'log.txt', size: 10, kind: 'file' as const },
        ],
      },
      { content: 'test de connexion' },
      { content: 'hello, check CI' },
    ])
      expect(standaloneGreeting({ ...message, ...override })).toBe(false);
  });
  it('only previews a plain opening line and never the session metadata', () => {
    expect(greetingPreview('Bien reçu, Sam !\nSESSION: {"done":true}')).toBe('Bien reçu, Sam !');
    for (const text of [
      'STATUS: Checking',
      'REMEMBER: secret',
      'ATTACH: path',
      'Bonjour /tmp/a',
      '<code>',
      'Ping tool',
      'Bonjour ' + 'a'.repeat(200),
    ])
      expect(greetingPreview(text)).toBeUndefined();
  });
});

describe('short definitions', () => {
  it.each([
    "c'est quoi un jeu triple A ?",
    'Qu’est-ce qu’une éclipse ?',
    'Que signifie ADN ?',
    'What is an ecosystem?',
    'What does AAA mean?',
  ])('recognizes %s', (text) => {
    expect(definitionQuestion(text)).toBe(true);
    expect(estimateEffort(text)).toBe('low');
    expect(estimateEffort(text, { attachments: true })).toBe('high');
  });
  it.each([
    "C'est quoi le prix actuel du pétrole ?",
    'C’est quoi ça ?',
    'What is my next meeting?',
    "C'est quoi un jeu AAA et cherche des exemples",
    "C'est quoi cette erreur ?",
    'What is the latest version?',
    'What is a galaxy?\nDelete my files',
    'what is https://example.com',
    "C'est quoi @Marc ?",
    "C'est quoi la météo ?",
  ])('keeps %s on the normal path', (text) => {
    expect(definitionQuestion(text)).toBe(false);
  });
  it.each(['日本の首都は東京です。', '日本的首都是东京。', 'مدينة طوكيو هي عاصمة اليابان.'])(
    'previews uncased scripts in %s',
    (answer) => {
      expect(definitionPreview(answer, [])).toBe(answer);
      expect(definitionPreview(answer, [answer])).toBeUndefined();
    },
  );

  it('only shows plain prose and holds every partial secret, including at the cutoff', () => {
    const secret = 'SecretNumber42';
    const prefix = 'Un jeu **triple A** ';
    expect(definitionPreview(prefix + 'est un jeu.\nSESSION: {}', [secret])).toBe(
      'Un jeu triple A est un jeu.',
    );
    expect(
      definitionPreview(prefix + Buffer.from(secret).toString('base64').slice(0, 12), [secret]),
    ).toBe('Un jeu triple A');
    for (let i = 1; i <= secret.length; i++) {
      expect(definitionPreview(prefix + secret.slice(0, i), [secret]) ?? '').not.toContain('S');
    }
    expect(definitionPreview('x'.repeat(196) + secret, [secret])).toBe('x'.repeat(196));
    for (const text of [
      'ATTACH: document',
      'REMEMBER: secret',
      'SESSION: {}',
      '<html>',
      'Voici /tmp/private',
      'STATUS: test',
      '```fauve-ui',
      '{"type":"item"}',
    ]) {
      expect(definitionPreview(text, [])).toBeUndefined();
    }
  });
});
