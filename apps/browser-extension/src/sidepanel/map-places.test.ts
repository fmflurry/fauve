import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Transcript } from '../core/chat-turn';
import { replyMaps, TranscriptView } from './Transcript';

const block = JSON.stringify({
  ui: [
    {
      type: 'box',
      children: [
        {
          type: 'map',
          markers: [
            {
              lat: 50.45,
              lng: 3.43,
              label: 'Cave <b>du</b> Moulin',
              group: 'gm',
              detail: 'Open Sunday',
              url: 'https://cave.example/"><img src=x onerror=alert(1)>',
            },
            { lat: 50.47, lng: 3.24, label: 'Vins Vivants', url: 'javascript:alert(1)' },
            { lat: 91, lng: 3.43, label: 'Dropped' },
          ],
          legend: [{ group: 'gm', label: 'Gault&Millau pick', color: '#c0392b' }],
        },
      ],
    },
  ],
});
const reply = `Here are the shops:\n\n\`\`\`fauve-ui\n${block}\n\`\`\``;

describe('a map in the side panel', () => {
  it('reads each map of a reply, nested ones too', () => {
    const [map] = replyMaps(reply);
    expect(map?.markers.map((marker) => marker.label)).toEqual([
      'Cave <b>du</b> Moulin',
      'Vins Vivants',
    ]);
    expect(replyMaps('no interface here')).toEqual([]);
  });

  it('shows the places as a plain list of text under the reply', () => {
    const state: Transcript = {
      messages: [
        {
          id: 'a1',
          botId: '00000000-0000-4000-8000-000000000001',
          role: 'assistant',
          content: reply,
          createdAt: '2026-11-30T10:00:00.000Z',
          sourceDeviceId: null,
          screenshotId: null,
        },
      ],
      pending: null,
      draft: '',
      status: null,
      approval: null,
      error: null,
      streaming: false,
      acknowledged: false,
    };
    const html = renderToStaticMarkup(
      createElement(TranscriptView, { transcript: state, onDecide: () => undefined }),
    );
    const list = html.slice(html.indexOf('<div class="map-places">'));
    expect(list).toContain('Map: 2 places');
    expect(list).toContain(
      'Cave &lt;b&gt;du&lt;/b&gt; Moulin (Gault&amp;Millau pick): Open Sunday',
    );
    expect(list).not.toContain('Dropped');
  });

  it('follows a place with its https link under a fixed label, and drops any other link', () => {
    const container = document.createElement('div');
    const state: Transcript = {
      messages: [
        {
          id: 'a2',
          botId: '00000000-0000-4000-8000-000000000001',
          role: 'assistant',
          content: reply,
          createdAt: '2026-11-30T10:00:00.000Z',
          sourceDeviceId: null,
          screenshotId: null,
        },
      ],
      pending: null,
      draft: '',
      status: null,
      approval: null,
      error: null,
      streaming: false,
      acknowledged: false,
    };
    container.innerHTML = renderToStaticMarkup(
      createElement(TranscriptView, { transcript: state, onDecide: () => undefined }),
    );
    const places = container.querySelector('.map-places');
    const links = [...(places?.querySelectorAll('a') ?? [])];
    expect(links).toHaveLength(1);
    const [link] = links;
    expect(link?.getAttribute('href')).toBe(
      new URL('https://cave.example/"><img src=x onerror=alert(1)>').href,
    );
    expect(link?.textContent).toBe('Open listing ↗');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(places?.querySelector('img, b')).toBeNull();
  });
});
