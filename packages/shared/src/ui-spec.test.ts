import { describe, expect, it } from 'vitest';
import {
  firstMermaidBlock,
  parseUiSpec,
  safeLinkUrl,
  splitInterfaces,
  telUrl,
  uiImageNames,
  uiNodeMax,
  uiSourceMaxLength,
  withoutInterfaces,
  youtubeVideo,
  youtubeVideos,
} from './ui-spec.js';

const plan = JSON.stringify({
  title: 'Team plan',
  state: { seats: 8, item: 1, 'bad key': 2 },
  ui: [
    { type: 'title', text: 'Team plan', color: 'red' },
    {
      type: 'card',
      children: [
        { type: 'slider', bind: 'seats', min: 1, max: 50 },
        { type: 'stat', label: 'Monthly', value: '{seats * 29}' },
        { type: 'marquee', text: 'gone' },
      ],
    },
    { type: 'input', bind: 'not a name' },
  ],
});

describe('parseUiSpec', () => {
  it('reads the state and the component tree, dropping what the catalog does not list', () => {
    const spec = parseUiSpec(plan);
    expect(spec?.title).toBe('Team plan');
    expect(spec?.state).toEqual({ seats: 8 });
    expect(spec?.nodes.map((node) => node.type)).toEqual(['title', 'box', 'input']);
    expect(spec?.nodes[0]?.props).toEqual({ text: 'Team plan' });
    expect(spec?.nodes[1]?.children.map((node) => node.type)).toEqual(['slider', 'stat']);
    expect(spec?.nodes[2]?.props).toEqual({});
  });

  it('keeps the state as the golem wrote it, and works nothing out', () => {
    const spec = parseUiSpec(
      JSON.stringify({
        state: { yearly: true, later: null },
        ui: [
          { type: 'toggle', bind: 'agreed' },
          { type: 'toggle', bind: 'later' },
          { type: 'slider', bind: 'guests', min: 2 },
          { type: 'slider', bind: 'rooms', min: '{guests + 1}' },
        ],
      }),
    );
    expect(spec?.state).toEqual({ yearly: true, later: null });
  });

  it('never lets a state name reach the prototype of the state', () => {
    const spec = parseUiSpec(
      '{"state":{"__proto__":{"agreed":true},"name":"Ada"},"ui":[{"type":"toggle","bind":"agreed"}]}',
    );
    expect(Object.entries(spec?.state ?? {})).toEqual([['name', 'Ada']]);
    expect(Object.getPrototypeOf(spec?.state)).toBe(Object.prototype);
  });

  it('accepts a text value alias without overriding text or other props', () => {
    const spec = parseUiSpec(
      '[{"type":"text","value":"hello"},{"type":"text","text":"first","value":"second"},{"type":"text","value":{"send":"no"}}]',
    );
    expect(spec?.nodes.map((node) => node.props)).toEqual([
      { text: 'hello' },
      { text: 'first' },
      {},
    ]);
  });

  it('takes a bare list, a single root node, or a ui object', () => {
    expect(parseUiSpec('[{"type":"divider"}]')?.nodes).toHaveLength(1);
    expect(parseUiSpec('{"type":"text","text":"hi"}')?.nodes[0]?.props).toEqual({ text: 'hi' });
    expect(parseUiSpec('{"ui":{"type":"divider"}}')?.nodes).toHaveLength(1);
    expect(parseUiSpec('{"title":"  ","ui":[{"type":"divider"}]}')?.title).toBe(null);
  });

  it('keeps a root component with its own props and children', () => {
    const spec = parseUiSpec(
      JSON.stringify({ type: 'box', title: 'Plan', tone: 'good', children: [{ type: 'divider' }] }),
    );
    expect(spec?.nodes).toEqual([
      {
        type: 'box',
        props: { title: 'Plan', tone: 'good' },
        children: [{ type: 'divider', props: {}, children: [] }],
      },
    ]);
  });

  it('refuses text that is not a spec', () => {
    expect(parseUiSpec('not json')).toBe(null);
    expect(parseUiSpec('42')).toBe(null);
    expect(parseUiSpec('{"ui": 3}')).toBe(null);
    expect(parseUiSpec('{"ui": [{"type": "nope"}]}')).toBe(null);
    expect(parseUiSpec(' '.repeat(uiSourceMaxLength + 1))).toBe(null);
  });

  it('caps the number of nodes and the depth', () => {
    const many = JSON.stringify(
      Array.from({ length: uiNodeMax + 50 }, () => ({ type: 'divider' })),
    );
    expect(parseUiSpec(many)?.nodes).toHaveLength(uiNodeMax);
    let deep: Record<string, unknown> = { type: 'divider' };
    for (let level = 0; level < 20; level += 1) {
      deep = { type: 'column', children: [deep] };
    }
    let depth = 0;
    for (let node = parseUiSpec(JSON.stringify(deep))?.nodes[0]; node; node = node.children[0]) {
      depth += 1;
    }
    expect(depth).toBe(12);
    expect(parseUiSpec(JSON.stringify(deep))?.nodes[0]?.type).toBe('column');
  });

  it('lists the attachment names its images draw', () => {
    const spec = parseUiSpec(
      JSON.stringify([
        { type: 'image', attachment: 'a.png' },
        { type: 'row', children: [{ type: 'image', attachment: 'b.png' }, { type: 'image' }] },
      ]),
    );
    expect(spec === null ? [] : uiImageNames(spec)).toEqual(['a.png', 'b.png']);
  });
});

describe('splitInterfaces', () => {
  it('keeps a message without blocks whole', () => {
    expect(splitInterfaces('Hello **there**')).toEqual([
      { kind: 'markdown', text: 'Hello **there**' },
    ]);
  });

  it('splits markdown, an interface, and an app in order', () => {
    const text = [
      'Here is your plan.',
      '```fauve-ui',
      '[{"type":"divider"}]',
      '```',
      'And a toy:',
      '~~~~fauve-app Drum Lab',
      '<p>```</p>',
      '~~~~',
    ].join('\n');
    const segments = splitInterfaces(text);
    expect(segments.map((segment) => segment.kind)).toEqual(['markdown', 'ui', 'markdown', 'app']);
    expect(segments[1]).toMatchObject({ kind: 'ui', source: '[{"type":"divider"}]' });
    expect(segments[3]).toEqual({ kind: 'app', source: '<p>```</p>', title: 'Drum Lab' });
  });

  it('marks a block whose closing fence has not arrived', () => {
    const segments = splitInterfaces('Working on it\n```fauve-ui\n{"ui": [');
    expect(segments).toEqual([
      { kind: 'markdown', text: 'Working on it' },
      { kind: 'pending', block: 'ui', text: '```fauve-ui\n{"ui": [' },
    ]);
  });

  it('keeps an unreadable block as a ui segment with no spec', () => {
    const segments = splitInterfaces('```fauve-ui\nnope\n```');
    expect(segments).toEqual([{ kind: 'ui', source: 'nope', spec: null }]);
  });

  it('leaves a fauve block shown inside another code block as its text', () => {
    const text = [
      '````markdown',
      '```fauve-ui',
      '[{"type":"divider"}]',
      '```',
      '````',
      'After.',
    ].join('\n');
    expect(splitInterfaces(text)).toEqual([{ kind: 'markdown', text }]);
    const after = `${text}\n\`\`\`fauve-ui\n[{"type":"divider"}]\n\`\`\``;
    expect(splitInterfaces(after).map((segment) => segment.kind)).toEqual(['markdown', 'ui']);
  });

  it('leaves other code blocks in the markdown', () => {
    const text = 'see `fauve-ui`\n```js\nx\n```';
    expect(splitInterfaces(text)).toEqual([{ kind: 'markdown', text }]);
  });

  it('splits a mermaid block into a diagram', () => {
    const text = ['The flow:', '```mermaid', 'stateDiagram-v2', '  A --> B', '```', 'Done.'].join(
      '\n',
    );
    expect(splitInterfaces(text)).toEqual([
      { kind: 'markdown', text: 'The flow:' },
      { kind: 'diagram', source: 'stateDiagram-v2\n  A --> B' },
      { kind: 'markdown', text: 'Done.' },
    ]);
  });

  it('marks a mermaid block whose closing fence has not arrived', () => {
    expect(splitInterfaces('```mermaid\nflowchart LR')).toEqual([
      { kind: 'pending', block: 'diagram', text: '```mermaid\nflowchart LR' },
    ]);
  });

  it('keeps a mermaid block shown inside another code block as its text', () => {
    const text = ['````markdown', '```mermaid', 'graph LR', '```', '````'].join('\n');
    expect(splitInterfaces(text)).toEqual([{ kind: 'markdown', text }]);
  });
});

describe('withoutInterfaces', () => {
  it('names each block in one line', () => {
    const text = `Plan:\n\`\`\`fauve-ui\n${plan}\n\`\`\`\n\`\`\`fauve-app\n<p></p>\n\`\`\`\n\`\`\`fauve-ui\nbad\n\`\`\``;
    expect(withoutInterfaces(text)).toBe(
      'Plan:\n[Interactive: Team plan]\n[App: interactive app]\n[Interactive: answer]',
    );
    expect(withoutInterfaces('```fauve-app Synth\nx\n```')).toBe('[App: Synth]');
    expect(withoutInterfaces('```fauve-app\nx')).toBe('[App]');
    expect(withoutInterfaces('```fauve-ui\nx')).toBe('[Interactive answer]');
    expect(withoutInterfaces('```mermaid\ngraph LR\n```')).toBe('[Diagram]');
    expect(withoutInterfaces('```mermaid\ngraph LR')).toBe('[Diagram]');
    expect(withoutInterfaces('plain')).toBe('plain');
  });

  it('names a block whose numbers are not numbers, without reading them', () => {
    const nested = `${'['.repeat(5000)}${']'.repeat(5000)}`;
    for (const block of [
      '{"ui":[{"type":"slider","bind":"a","min":{"toString":1}}]}',
      '{"state":{"o":{"toString":1}},"ui":[{"type":"slider","bind":"a","min":"{o}"}]}',
      `{"ui":[{"type":"slider","bind":"a","min":${nested}}]}`,
      `{"state":{"d":${nested}},"ui":[{"type":"slider","bind":"a","min":"x{d}"}]}`,
    ]) {
      expect(withoutInterfaces(`\`\`\`fauve-ui\n${block}\n\`\`\``)).toBe('[Interactive: answer]');
    }
  });
});

describe('youtubeVideo', () => {
  it('reads every common YouTube link form', () => {
    expect(youtubeVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s')).toEqual({
      id: 'dQw4w9WgXcQ',
      start: 90,
    });
    expect(youtubeVideo('https://youtu.be/dQw4w9WgXcQ?t=42')?.start).toBe(42);
    expect(youtubeVideo('https://m.youtube.com/shorts/dQw4w9WgXcQ')?.id).toBe('dQw4w9WgXcQ');
    expect(youtubeVideo('http://youtube.com/embed/dQw4w9WgXcQ?start=7')?.start).toBe(7);
    expect(youtubeVideo('https://www.youtube.com/live/dQw4w9WgXcQ')?.id).toBe('dQw4w9WgXcQ');
    expect(youtubeVideo('dQw4w9WgXcQ')).toEqual({ id: 'dQw4w9WgXcQ', start: 0 });
    expect(youtubeVideo('https://youtu.be/dQw4w9WgXcQ?t=1h')?.start).toBe(3600);
  });

  it('refuses other links and malformed ids', () => {
    expect(youtubeVideo('https://evil.com/watch?v=dQw4w9WgXcQ')).toBe(null);
    expect(youtubeVideo('https://www.youtube.com/watch?v=short')).toBe(null);
    expect(youtubeVideo('https://www.youtube.com/channel/abc')).toBe(null);
    expect(youtubeVideo('javascript:alert(1)')).toBe(null);
    expect(youtubeVideo('not a link')).toBe(null);
    expect(youtubeVideo('https://youtu.be/dQw4w9WgXcQ?t=junk')?.start).toBe(0);
    expect(youtubeVideo('https://youtu.be/dQw4w9WgXcQ?t=999999')?.start).toBe(0);
  });
});

describe('youtubeVideos', () => {
  it('lists each linked video once, in order, at most four', () => {
    const text = [
      'Watch https://youtu.be/aaaaaaaaaaa, and [this](https://www.youtube.com/watch?v=bbbbbbbbbbb).',
      'Again https://youtu.be/aaaaaaaaaaa',
      'https://youtu.be/ccccccccccc https://youtu.be/ddddddddddd https://youtu.be/eeeeeeeeeee',
      'https://example.com/x',
    ].join('\n');
    expect(youtubeVideos(text).map((video) => video.id)).toEqual([
      'aaaaaaaaaaa',
      'bbbbbbbbbbb',
      'ccccccccccc',
      'ddddddddddd',
    ]);
  });
});

describe('firstMermaidBlock', () => {
  it('takes the first clean block, backticks or tildes, after the text around it', () => {
    const reply = [
      'STATUS: Cartes ajoutées',
      'Three cards are on the board.',
      '```mermaid',
      'stateDiagram-v2',
      '  [*] --> Todo',
      '  Todo --> Done',
      '```',
      '```mermaid',
      'flowchart LR',
      '```',
    ].join('\n');
    expect(firstMermaidBlock(reply)).toBe('stateDiagram-v2\n  [*] --> Todo\n  Todo --> Done');
    expect(firstMermaidBlock('~~~mermaid\nflowchart LR\n  A --> B\n~~~')).toBe(
      'flowchart LR\n  A --> B',
    );
  });

  it('is null with no block, an open fence, an empty block, or a block too long to draw', () => {
    expect(firstMermaidBlock('No diagram.')).toBe(null);
    expect(firstMermaidBlock('```mermaid\nflowchart LR')).toBe(null);
    expect(firstMermaidBlock('```mermaid\n```')).toBe(null);
    expect(firstMermaidBlock(`\`\`\`mermaid\n${'x'.repeat(20_001)}\n\`\`\``)).toBe(null);
    expect(firstMermaidBlock('```ts\nconst x = 1;\n```')).toBe(null);
  });
});

describe('tel: links', () => {
  it('dials a number with digits, a leading +, and the separators people type', () => {
    expect(telUrl('tel:+33612345678')).toBe('tel:+33612345678');
    expect(telUrl('tel:+33 6 12 34 56 78')).toBe('tel:+33612345678');
    expect(telUrl('tel:+33%206%2012%2034%2056%2078')).toBe('tel:+33612345678');
    expect(telUrl('TEL:(01) 23-45.67.89')).toBe('tel:0123456789');
    expect(telUrl(' tel:112 ')).toBe('tel:112');
  });

  it('refuses anything else after tel:', () => {
    for (const bad of [
      'tel:javascript:alert(1)',
      'tel:+33<script>',
      'tel:+33612345678;ext=12',
      'tel:+33612345678?x=1',
      'tel:+33612345678#a',
      'tel:33+612345678',
      'tel:12',
      'tel:+1234567890123456',
      'tel:%E0%A4%A',
      'tel:',
      '+33612345678',
      'https://example.com',
    ]) {
      expect(telUrl(bad)).toBe(null);
    }
  });

  it('lets a link leave only for http, https, a valid tel: number, or a mail app link', () => {
    expect(safeLinkUrl('tel:+33 6 12 34 56 78')).toBe('tel:+33612345678');
    expect(safeLinkUrl('mailto:a@b.co')).toBe('mailto:a@b.co');
    expect(safeLinkUrl('message:<a1@mail.example.com>')).toBe('message:%3Ca1@mail.example.com%3E');
    expect(safeLinkUrl('ms-outlook://emails')).toBe('ms-outlook://emails');
    expect(safeLinkUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeLinkUrl('http://example.com')).toBe('http://example.com/');
    for (const bad of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'mailto:a@b',
      'mailto:javascript:alert(1)',
      'message:javascript:alert(1)',
      'ms-outlook:javascript:alert(1)',
      'sms:+33612345678',
      'facetime:+33612345678',
      'vbscript:x',
      'tel:javascript:alert(1)',
      'not a url',
    ]) {
      expect(safeLinkUrl(bad)).toBe(null);
    }
  });
});
