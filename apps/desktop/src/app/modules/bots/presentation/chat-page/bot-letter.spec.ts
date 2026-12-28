import {
  botLetter,
  letterPeek,
  plainText,
  senderPreview,
} from '@/modules/bots/presentation/chat-page/bot-letter';

describe('botLetter', () => {
  it('reads the sender and the words of a reply another bot sent', () => {
    const content =
      'From Chef des Golems (another bot, not the owner):\n<<bot-dbea9effcc7db81e0a83627d>>\n**Name:** `executor`\n\nDone.\n<</bot-dbea9effcc7db81e0a83627d>>';
    expect(botLetter(content)).toEqual({
      from: 'Chef des Golems',
      text: '**Name:** `executor`\n\nDone.',
    });
  });

  it('reads the status and id of a completion report (ADR 0269)', () => {
    const done =
      'From Tab Pilot (another bot, not the owner): task report [done] #0123abcd\n<<bot-ab>>\nTab open.\n<</bot-ab>>';
    expect(botLetter(done)).toEqual({
      from: 'Tab Pilot',
      text: 'Tab open.',
      report: { status: 'done', id: '0123abcd' },
    });
    const failed =
      'From Tab Pilot (another bot, not the owner): task report [failed] #0123abcd\n<<bot-ab>>\nFailed: offline\n\nNo tab.\n<</bot-ab>>';
    expect(botLetter(failed)?.report).toEqual({ status: 'failed', id: '0123abcd' });
    expect(plainText(failed)).toBe('Tab Pilot: Failed: offline\n\nNo tab.');
  });

  it('reads no report from a head it does not know', () => {
    expect(
      botLetter(
        'From Bob (another bot, not the owner): task report [maybe] #12\n<<bot-ab>>\nhi\n<</bot-ab>>',
      ),
    ).toBeNull();
  });

  it("leaves the owner's own words alone", () => {
    expect(botLetter('From Bob (another bot, not the owner): hi')).toBeNull();
    expect(botLetter('connect to executor.sh like @Chef des Golems does')).toBeNull();
  });

  it('needs the closing fence to match the opening one', () => {
    expect(
      botLetter('From Bob (another bot, not the owner):\n<<bot-aa>>\nhi\n<</bot-bb>>'),
    ).toBeNull();
  });

  it('keeps a name with brackets and a fence-like line inside the words', () => {
    const inner = 'From C (another bot, not the owner):\n<<bot-cd>>\nhi\n<</bot-cd>>';
    expect(
      botLetter(`From Bot (v2) (another bot, not the owner):\n<<bot-ab>>\n${inner}\n<</bot-ab>>`),
    ).toEqual({ from: 'Bot (v2)', text: inner });
  });

  it('copies and quotes a letter without its fence lines', () => {
    expect(plainText('From Bob (another bot, not the owner):\n<<bot-ab>>\nhi\n<</bot-ab>>')).toBe(
      'Bob: hi',
    );
    expect(plainText('just me')).toBe('just me');
  });

  it('omits a repeated sender in previews only and keeps names that are part of the sentence', () => {
    const preview = (text: string) => senderPreview({ from: 'Jeff', text });
    expect(preview('Jeff. Réponse à ta question')).toBe('Réponse à ta question');
    expect(preview('Jeff: **Done**')).toBe('Done');
    expect(preview('Jeff a terminé.')).toBe('Jeff a terminé.');
    expect(preview('Jeff.ts')).toBe('Jeff.ts');
    expect(preview('Medic. Done.')).toBe('Medic. Done.');
    expect(preview('Jeff.')).toBe('Jeff.');
  });

  it('peeks at a letter as one plain line, without its markdown marks', () => {
    expect(
      letterPeek('## Mail\n\n- **GitHub** asks: see `settings` or [the page](https://x.test/a)'),
    ).toBe('Mail GitHub asks: see settings or the page');
    expect(letterPeek('> quoted\n1. first ~~gone~~')).toBe('quoted first gone');
    expect(letterPeek('keeps snake_case and 2 * 3')).toBe('keeps snake_case and 2 * 3');
    expect(letterPeek('2*3 and a*b in src/**/*.ts')).toBe('2*3 and a*b in src/**/*.ts');
    expect(letterPeek('2**3, a__b and 2 * 3')).toBe('2**3, a__b and 2 * 3');
    expect(letterPeek('**✅ Done** then **"quoted"** and *(note)*')).toBe(
      '✅ Done then "quoted" and (note)',
    );
    expect(letterPeek('a'.repeat(200))).toBe(`${'a'.repeat(140)}…`);
  });

  it('reads only the head of a very long letter', () => {
    const started = performance.now();
    expect(letterPeek(`${'['.repeat(200_000)}x`)).toBe(`${'['.repeat(140)}…`);
    expect(letterPeek(`${'\n'.repeat(200_000)}x`)).toBe('');
    expect(letterPeek(`${'*'.repeat(200_000)}x`)).toBe(`${'*'.repeat(140)}…`);
    expect(letterPeek(`${'a'.repeat(2000)}TAIL`, 5000)).not.toContain('TAIL');
    expect(performance.now() - started).toBeLessThan(500);
  });
});
