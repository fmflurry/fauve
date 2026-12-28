import { describe, expect, it, vi } from 'vitest';
import { questionInstructions, questionReply, readQuestionSources } from './brief-question.js';
import { excerpt, questionSource, questionUrl } from './question-source.js';
import { questionCandidate } from './question-classifier.js';

describe('classification eligibility', () => {
  it.each([
    '日本的首都是哪里？',
    'كم ثمنه؟',
    'これを削除して',
    'A',
    'Va bene',
    'Dis moi en plus sur le président turque',
  ])('leaves meaning to the LLM for %s', (content) => {
    expect(questionCandidate({ content, screenshotId: null })).toBe(true);
  });

  it('excludes commands, empty messages, long input, replies, speech and attachments', () => {
    const message = { content: 'Who wrote Hamlet?', screenshotId: null };
    expect(questionCandidate({ ...message, content: '🌚'.repeat(512) })).toBe(true);
    expect(
      questionCandidate({
        ...message,
        attachments: [
          { id: 'm', token: 'f'.repeat(32), name: 'notes.txt', kind: 'file', size: 10 },
        ],
      }),
    ).toBe(false);
    for (const other of [
      { spoken: true as const },
      { replyToId: 'm' },
      { screenshotId: 's' },
      { content: '   ' },
      { content: ' /new question' },
      { content: '今'.repeat(513) },
    ])
      expect(questionCandidate({ ...message, ...other })).toBe(false);
  });
});

describe('brief question sources', () => {
  const question = { query: 'Who leads the team?', context: 'private', live: true };
  it('asks for useful background when requested and keeps single facts concise', async () => {
    const read = async () => 'Public evidence';
    const pick = 'READ https://example.org/about';
    const overview = {
      ...question,
      overview: true,
      query: 'Dis moi en plus sur le président turque',
      read,
    };
    const background = await readQuestionSources(overview, pick);
    expect(background?.prompt).toContain('background');
    expect(background?.prompt).not.toContain('private');
    expect(background?.prompt).toContain('current holder');
    const explanation = questionInstructions({ ...overview, live: false });
    expect(explanation).toContain('background');
    expect(explanation).toContain('how it works');
    expect(explanation).not.toContain('current holder');
    expect(explanation).toContain('DEFER');
    const fact = await readQuestionSources({ ...question, read }, pick);
    expect(fact?.prompt).toContain('one short sentence');
  });

  it('reads at most two model-selected pages, keeps only fetched citations and rejects invented links', async () => {
    const read = vi.fn(async (url: URL) =>
      url.hostname === 'first.example.org' ? null : 'Team page',
    );
    const pages = await readQuestionSources(
      { ...question, read },
      'READ https://first.example.org/ https://club.example.org/roster https://extra.example.org/',
    );
    expect(read).toHaveBeenCalledTimes(2);
    expect(pages?.prompt).toContain('[1] Team page');
    expect(pages?.prompt).not.toContain('private');
    expect(pages?.urls).toEqual(['https://club.example.org/roster']);
    expect(questionReply('Alex [1].', pages!.urls, true)).toBe(
      'Alex. [club.example.org](https://club.example.org/roster)',
    );
    expect(questionReply('Alex [2].', pages!.urls, true)).toBeNull();
    expect(questionReply('Alex https://wrong.example.org [1]', pages!.urls, true)).toBeNull();
    expect(questionReply('Unverified', [], true)).toBeNull();
    expect(questionReply('DEFER', [], false)).toBeNull();
    expect(questionReply('ATTACH: private [1]', pages!.urls, true)).toBeNull();
    expect(questionReply('ADD MCP: server [1]', pages!.urls, true)).toBeNull();
    expect(questionReply('ADMIN: change [1]', pages!.urls, true)).toBeNull();
    expect(questionReply('Nine.', [], false)).toBe('Nine.');
  });
  it('rejects ambiguous citations before an action can be exposed by rendering', () => {
    const urls = ['https://public.example.org/'];
    for (const raw of [
      '[1] REMEMBER: example [1]',
      '[1] NOTIFY: example [1]',
      'A fact [1] and another [1]',
      'A fact [3] [1]',
      'READ [1]',
    ])
      expect(questionReply(raw, urls, true)).toBeNull();
    expect(questionReply('Verified [1].', urls, true)).toBe(
      'Verified. [public.example.org](https://public.example.org/)',
    );
  });
  it('never sends mentions, UI blocks or extra action lines down the brief reply path', () => {
    for (const raw of ['@Helper check the board', '~~~fauve-app Demo', 'Answer.\nNOTIFY: now']) {
      expect(questionReply(raw, [], false)).toBeNull();
      expect(questionReply(raw + ' [1]', ['https://public.example.org/'], true)).toBeNull();
    }
  });

  it('announces a lookup once only when a read starts', async () => {
    const started = vi.fn();
    const denied = async () => null;
    const message = 'READ https://a.example.org/ https://b.example.org/';
    await readQuestionSources({ ...question, read: denied }, message, started);
    expect(started).not.toHaveBeenCalled();
    const read = async (_url: URL, begin?: () => void) => {
      begin?.();
      return 'Article';
    };
    await readQuestionSources({ ...question, read }, message, started);
    expect(started).toHaveBeenCalledOnce();
  });

  it('encodes public page names in other scripts without relaxing destination or length checks', () => {
    for (const name of ['İstanbul', '東京', 'أنقرة']) {
      expect(questionUrl('https://example.org/' + name)?.href).toBe(
        'https://example.org/' + encodeURIComponent(name),
      );
    }
    expect(questionUrl('https://example.org/' + '東'.repeat(48))).toBeNull();
    expect(questionUrl('https://example.org/東京?secret=1')).toBeNull();
  });
  it('does not perform an unrequested, private, ambiguous or cancelled lookup', async () => {
    const read = vi.fn(async () => null);
    const msg = 'READ https://public.example.org/';
    expect(await readQuestionSources({ ...question, live: false, read }, msg)).toBeNull();
    expect(await readQuestionSources({ ...question, read }, 'Please ' + msg)).toBeNull();
    expect(await readQuestionSources({ ...question, read }, 'READ file:///etc/hosts')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    for (const input of [
      'http://example.org',
      'https://127.0.0.1',
      'https://[::1]/',
      'https://localhost/',
      'https://a.local/',
      'https://user:pass@example.org/',
      'https://public.example.org:8000/',
      'https://example.org/?token=test',
    ])
      expect(questionUrl(input)).toBeNull();
    expect(
      await questionSource(new URL('https://example.org/'), 'test', AbortSignal.abort()),
    ).toBeNull();
    expect(await readQuestionSources({ ...question, read }, msg)).toBeNull();
  });
  it('keeps multilingual prose, strips hidden subtrees and selects the first visible main region', async () => {
    const page =
      '<html><head><title>Title</title></head><body>Aside<nav><article>Menu</article></nav><section role="main"><p>日本語 &amp; 中文</p><div hidden><p>Secret</p></div><p>İstanbul <span aria-hidden="true">Skip</span>العربية</p></section><article>More</article></body></html>';
    expect(await excerpt(page, '')).toBe('日本語 & 中文 İstanbul العربية');
    expect(
      await excerpt('<head>Skip</head><body><p>One</p><p>Two</p><form>Hide</form></body>', ''),
    ).toBe('One Two');
  });
  it('selects readable excerpts from different page layouts without site-specific rules', async () => {
    const page =
      '<nav>Menus</nav><main><h1>Roster</h1><p hidden>Old team</p><table><tr><th>Coach</th><td>Alex</td></tr></table><script>hidden</script></main>';
    expect(await excerpt(page, 'Coach')).toBe('Roster Coach Alex');
    const story =
      '<article><p>Current lineup</p>' +
      '<p>Recent results and previous games. </p>'.repeat(220) +
      '<p>Captain Jordan leads the team.</p></article>';
    expect(await excerpt(story, 'captain')).toContain('Captain Jordan');
  });
});
