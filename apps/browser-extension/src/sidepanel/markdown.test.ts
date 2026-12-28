import type { ChatMessage } from '@fauve/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Transcript } from '../core/chat-turn';
import { renderMarkdown } from './markdown';
import { TranscriptView } from './Transcript';

function dom(html: string): HTMLElement {
  const box = document.createElement('div');
  box.innerHTML = html;
  return box;
}

function message(role: ChatMessage['role'], content: string, id: string): ChatMessage {
  return {
    id,
    botId: '00000000-0000-4000-8000-000000000001',
    role,
    content,
    createdAt: '2026-11-28T10:00:00.000Z',
    sourceDeviceId: null,
    screenshotId: null,
  };
}

function transcript(change: Partial<Transcript>): Transcript {
  return {
    messages: [],
    pending: null,
    draft: '',
    status: null,
    approval: null,
    error: null,
    streaming: false,
    acknowledged: false,
    ...change,
  };
}

function view(state: Transcript): HTMLElement {
  return dom(
    renderToStaticMarkup(
      createElement(TranscriptView, { transcript: state, onDecide: () => undefined }),
    ),
  );
}

describe('renderMarkdown', () => {
  it('renders headings, lists, code, and tables', () => {
    const html = dom(
      renderMarkdown(
        [
          '# Title',
          '## Part',
          '',
          '- one',
          '- two',
          '',
          '1. first',
          '',
          'Run `pnpm build` now.',
          '',
          '```ts',
          'const a = 1 < 2;',
          '```',
          '',
          '| Name | Count |',
          '| --- | --- |',
          '| apples | 3 |',
        ].join('\n'),
      ),
    );
    expect(html.querySelector('h1')?.textContent).toBe('Title');
    expect(html.querySelector('h2')?.textContent).toBe('Part');
    expect([...html.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual([
      'one',
      'two',
    ]);
    expect(html.querySelector('ol > li')?.textContent).toBe('first');
    expect(html.querySelector('p > code')?.textContent).toBe('pnpm build');
    expect(html.querySelector('pre > code')?.textContent).toBe('const a = 1 < 2;\n');
    expect(html.querySelector('table th')?.textContent).toBe('Name');
    expect(html.querySelector('table td')?.textContent).toBe('apples');
  });

  it('keeps a single line break, as in a chat', () => {
    expect(dom(renderMarkdown('one\ntwo')).querySelector('br')).not.toBeNull();
  });

  it('shows an image as its alt text and loads nothing', () => {
    const html = dom(renderMarkdown('See ![the chart](https://evil.test/leak?q=secret) here.'));
    expect(html.querySelector('img')).toBeNull();
    expect(html.textContent).toBe('See the chart here.');
    expect(html.innerHTML).not.toContain('evil.test');
  });

  it('escapes raw HTML instead of rendering it', () => {
    const html = dom(renderMarkdown('Hello <b>bold</b>\n\n<div class="x">block</div>'));
    expect(html.querySelector('b')).toBeNull();
    expect(html.querySelector('div')).toBeNull();
    expect(html.textContent).toContain('<b>bold</b>');
    expect(html.textContent).toContain('<div class="x">block</div>');
  });

  it('strips a script payload', () => {
    const html = dom(renderMarkdown('<script>alert(1)</script>\n\nText <script>alert(2)</script>'));
    expect(html.querySelector('script')).toBeNull();
    expect(html.innerHTML).not.toContain('<script');
  });

  it('strips an img onerror payload', () => {
    const html = dom(
      renderMarkdown('<img src=x onerror="alert(1)">\n\nInline <img src=x onerror=alert(2)>'),
    );
    expect(html.querySelector('img')).toBeNull();
    expect(html.querySelector('[onerror]')).toBeNull();
    expect(html.innerHTML).not.toMatch(/<img/i);
  });

  it('drops a javascript: link target', () => {
    const link = dom(renderMarkdown('[click](javascript:alert(1))')).querySelector('a');
    expect(link?.getAttribute('href') ?? '').not.toMatch(/javascript:/i);
  });

  it('opens links in a new tab without an opener or referrer', () => {
    const html = dom(
      renderMarkdown('Read [the docs](https://example.com/docs) and https://example.org.'),
    );
    const links = [...html.querySelectorAll('a')];
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(links[0]?.getAttribute('href')).toBe('https://example.com/docs');
  });
});

describe('TranscriptView', () => {
  it('renders a golem reply as markdown', () => {
    const html = view(
      transcript({ messages: [message('assistant', '## Done\n\n- **one**', 'a1')] }),
    );
    const reply = html.querySelector('.message.assistant .markdown');
    expect(reply?.querySelector('h2')?.textContent).toBe('Done');
    expect(reply?.querySelector('li > strong')?.textContent).toBe('one');
  });

  it('renders the streaming draft as markdown', () => {
    const html = view(transcript({ draft: 'Working on `build`\n\n1. step', streaming: true }));
    const draft = html.querySelector('.message.assistant.streaming .markdown');
    expect(draft?.querySelector('code')?.textContent).toBe('build');
    expect(draft?.querySelector('ol > li')?.textContent).toBe('step');
  });

  it('keeps the owner message as plain text', () => {
    const typed = '# Not a title\n\n**not bold** <b>tag</b>';
    const html = view(
      transcript({
        messages: [message('user', typed, 'u1')],
        pending: { requestId: 'r1', content: '- not a list' },
      }),
    );
    const rows = html.querySelectorAll('.message.user .text');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toBe(typed);
    expect(rows[1]?.textContent).toBe('- not a list');
    expect(
      html.querySelector(
        '.message.user h1, .message.user strong, .message.user b, .message.user ul',
      ),
    ).toBeNull();
    expect(html.querySelector('.message.user .markdown')).toBeNull();
  });
});
