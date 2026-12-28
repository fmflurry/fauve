import { messageExcerpt } from '@/modules/bots/presentation/message-excerpt';

describe('messageExcerpt', () => {
  it("shows a bot's letter as its sender and words, without the fence", () => {
    expect(
      messageExcerpt('From Bob (another bot, not the owner):\n<<bot-ab>>\nhi\nthere\n<</bot-ab>>'),
    ).toBe('Bob: hi there');
  });

  it('names an app instead of quoting its code', () => {
    expect(messageExcerpt('Try it:\n```fauve-app Synth\n<p>x</p>\n```')).toBe(
      'Try it: [App: Synth]',
    );
  });
});
