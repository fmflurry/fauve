import { describe, expect, it } from 'vitest';
import { SpeechDetector, SpokenReply } from './voice-call';

describe('live speech', () => {
  it('ignores a click, keeps the start of a quiet word and bridges a short pause', () => {
    const detector = new SpeechDetector();
    const frames = (n: number, v: number) =>
      Array.from({ length: n }, () => detector.push(new Float32Array(320).fill(v), false)).filter(
        Boolean,
      );
    expect([...frames(2, 0.2), ...frames(32, 0)]).toEqual([]);
    expect(frames(8, 0.012)).toEqual(['start']);
    expect(frames(12, 0)).toEqual([]);
    expect(frames(10, 0.02)).toEqual([]);
    const heard = frames(25, 0);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toBeInstanceOf(Uint8Array);
    expect((heard[0] as Uint8Array).byteLength).toBeGreaterThan(30 * 640);
  });
  it('does not send an unfinished request in continuous noise', () => {
    const detector = new SpeechDetector();
    const noise = new Float32Array(320).fill(0.05);
    for (let i = 0; i < 2999; i++) detector.push(noise, false);
    expect(detector.push(noise, false)).toBe('limit');
  });
  it('cuts in during playback only after sustained speech and discards a muted fragment', () => {
    const detector = new SpeechDetector();
    const loud = () => detector.push(new Float32Array(320).fill(0.07), true);
    expect(Array.from({ length: 5 }, loud).filter(Boolean)).toEqual([]);
    expect(Array.from({ length: 5 }, loud).filter(Boolean)).toEqual(['start']);
    detector.reset();
    expect(
      Array.from({ length: 30 }, () => detector.push(new Float32Array(320), false)).filter(Boolean),
    ).toEqual([]);
  });
  it('starts on the first sentence, omits markup and does not replay the final message', () => {
    const reply = new SpokenReply();
    expect(reply.push('**Salut** ! Voici un')).toEqual(['Salut !']);
    expect(reply.push(' [lien](https://example.org).\n```fauve-ui\n{"text":"Private."}\n')).toEqual(
      ['Voici un lien.'],
    );
    expect(reply.push('```\nÀ demain')).toEqual([]);
    expect(
      reply.finish(
        '**Salut** ! Voici un [lien](https://example.org).\n```fauve-ui\n{"text":"Private."}\n```\nÀ demain',
      ),
    ).toEqual(['À demain']);
  });
  it('never speaks URL fragments split at a punctuation boundary', () => {
    const reply = new SpokenReply();
    expect(reply.push('Voici https://exemple.')).toEqual([]);
    expect(reply.push('fr/doc?')).toEqual([]);
    expect(reply.push('token=demo')).toEqual([]);
    expect(reply.finish('')).toEqual(['Voici']);
    const query = new SpokenReply();
    expect(query.push('HTTPS://example.org/doc?')).toEqual([]);
    expect(query.push('token=demo!')).toEqual([]);
    expect(query.finish('')).toEqual([]);
    const markdown = new SpokenReply();
    expect(markdown.push('[Aide](/guide?')).toEqual([]);
    expect(markdown.push('token=demo). ')).toEqual(['Aide.']);
    expect(markdown.finish('')).toEqual([]);
  });

  it('never reads directives, fenced code or raw links', () => {
    expect(
      new SpokenReply().finish(
        'Bonjour.\n  ADD MCP: secret\nDELETE BOT: hidden\nSESSION: {"done":true}\n```js\nalert(1)\n```\nhttps://example.org',
      ),
    ).toEqual(['Bonjour.']);
  });
});

describe('speech latency', () => {
  it('speculates after 180ms but discards a mid-sentence preview after a 320ms pause', () => {
    const previews: (Uint8Array | null)[] = [];
    const detector = new SpeechDetector(
      (pcm) => previews.push(pcm),
      () => true,
    );
    const feed = (count: number, value = 0) =>
      Array.from({ length: count }, () =>
        detector.push(new Float32Array(320).fill(value), false),
      ).filter(Boolean);
    expect(feed(50, 0.2)).toEqual(['start']);
    expect(feed(9)).toEqual([]);
    expect(previews).toHaveLength(1);
    expect(feed(7)).toEqual([]);
    expect(feed(20, 0.2)).toEqual([]);
    expect(previews[1]).toBeNull();
    expect(feed(23)).toEqual([]);
    expect(feed(1)).toHaveLength(1);
    expect(previews[2]?.length).toBeGreaterThan(previews[0]!.length);
    feed(40, 0.2);
    expect(feed(17)).toEqual([]);
    expect(feed(1)).toHaveLength(1);
  });
  it('speaks a short answer without waiting for commit and can start on a long clause', () => {
    const reply = new SpokenReply();
    expect(reply.push('Lisbonne.')).toEqual(['Lisbonne.']);
    expect(reply.finish('Lisbonne.')).toEqual([]);
    expect(reply.push('Je peux déjà te donner une première réponse, puis vérifier')).toEqual([
      'Je peux déjà te donner une première réponse,',
    ]);
    expect(reply.finish('')).toEqual(['puis vérifier']);
  });
});
