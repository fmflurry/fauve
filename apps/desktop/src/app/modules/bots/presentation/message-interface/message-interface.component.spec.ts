import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { splitInterfaces, type MessageAttachment } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import {
  InterfacesPipe,
  ListedAttachmentsPipe,
  YoutubeLinksPipe,
} from '@/modules/bots/presentation/chat-page/interfaces.pipe';
import { MessageInterface, type InterfaceSegment } from './message-interface.component';

vi.mock('mermaid/dist/mermaid.esm.min.mjs', () => ({
  default: {
    initialize: () => undefined,
    render: async (_id: string, source: string) => ({
      svg: `<svg data-source="${source.replace(/"/g, '')}"></svg>`,
    }),
  },
}));

async function render(text: string, draft = false) {
  await TestBed.configureTestingModule({
    imports: [MessageInterface],
    providers: [{ provide: GatewayConnection, useValue: { url: signal('http://127.0.0.1:4937') } }],
  }).compileComponents();
  const part = splitInterfaces(text).find((segment) => segment.kind !== 'markdown');
  const fixture = TestBed.createComponent(MessageInterface);
  fixture.componentRef.setInput('part', part as InterfaceSegment);
  fixture.componentRef.setInput('draft', draft);
  fixture.componentRef.setInput('stateKey', 'm:0');
  const sent: string[] = [];
  fixture.componentInstance.send.subscribe((text) => sent.push(text));
  fixture.detectChanges();
  return { host: fixture.nativeElement as HTMLElement, sent };
}

describe('MessageInterface', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('draws an interface and passes its sends on', async () => {
    const { host, sent } = await render(
      '```fauve-ui\n[{"type":"button","label":"Go","action":{"send":"go"}}]\n```',
    );
    host.querySelector<HTMLButtonElement>('.ui-button')?.click();
    expect(sent).toEqual(['go']);
  });

  it('keeps an interface still while its reply streams', async () => {
    const { host } = await render(
      '```fauve-ui\n[{"type":"button","label":"Go","action":{"send":"go"}}]\n```',
      true,
    );
    expect(host.querySelector('fieldset')?.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('.ui-button')?.matches(':disabled')).toBe(true);
  });

  it('draws an app block', async () => {
    const { host } = await render('```fauve-app Synth\n<p>hi</p>\n```');
    expect(host.querySelector('fauve-app-block .app-title')?.textContent).toBe('Synth');
  });

  it('draws a mermaid block as a diagram', async () => {
    const { host } = await render('The flow:\n```mermaid\nstateDiagram-v2\n  A --> B\n```');
    expect(host.querySelector('fauve-mermaid')).not.toBeNull();
    expect(host.textContent).not.toContain('stateDiagram-v2');
  });

  const comparison = [
    '```fauve-ui',
    JSON.stringify({
      title: 'Les offres',
      ui: [
        {
          type: 'table',
          columns: [
            { label: 'Critère', value: 'item.critere' },
            { label: 'Pro', value: 'item.openai' },
          ],
          rows: [{ critere: 'Prix', openai: '103 €/mois' }],
        },
        { type: 'text', value: 'En pratique' },
      ],
    }),
  ].join('\n');

  it.each(['', '```', '\n```', '\r\n```\r\n'])(
    'renders a finished comparison with ending %j',
    async (ending) => {
      const { host } = await render(comparison + ending);
      expect([...host.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual([
        'Prix',
        '103 €/mois',
      ]);
      expect(host.textContent).toContain('En pratique');
      expect(host.querySelector('pre')).toBeNull();
    },
  );

  it('waits for the end of a draft even when the JSON looks complete', async () => {
    const { host } = await render(comparison, true);
    expect(host.textContent).toContain('Building the interface');
    expect(host.querySelector('table')).toBeNull();
  });

  it.each(['', '\n```'])(
    'keeps only whole rows when the next row is cut off %j',
    async (ending) => {
      const { host } = await render(
        '```fauve-ui\n{"ui":[{"type":"button","label":"Send","action":{"send":"go"}},{"type":"table","columns":["name","price"],"rows":[{"name":"Tea ] }","price":0},{"name":"Cof' +
          ending,
      );
      expect([...host.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual([
        'Tea ] }',
        '0',
      ]);
      expect(host.textContent).toContain('incomplete');
      expect(host.querySelector('button,pre')).toBeNull();
    },
  );

  it('uses the row keys if the reply ends before the columns', async () => {
    const { host } = await render(
      '~~~fauve-ui\n{"type":"table","rows":[{"Prix":"10 €","Frais":false}], "columns":[',
    );
    expect([...host.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual([
      'Prix',
      'Frais',
    ]);
    expect([...host.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual([
      '10 €',
      'false',
    ]);
  });

  it('keeps column labels written after the rows of a complete table', async () => {
    const { host } = await render(
      '```fauve-ui\n{"ui":[{"rows":[["10 €"]],"columns":["Prix"],"type":"table"},',
    );
    expect(host.querySelector('th')?.textContent).toBe('Prix');
    expect(host.querySelector('td')?.textContent).toBe('10 €');
  });

  it('does not recover a nested action or a row inside a broken string', async () => {
    const { host } = await render(
      '```fauve-ui\n{"type":"button","label":"Send","action":{"send":"go"},"rows":[{"name":"Tea"}],',
    );
    expect(host.querySelector('button,table,pre')).toBeNull();
    expect(host.textContent).toContain('try again');
  });

  it('keeps the table when the source links are cut off', async () => {
    const { host } = await render(comparison.slice(0, -2) + ',{"type":"link","url":"https://');
    expect(host.textContent).toContain('103 €/mois');
    expect(host.querySelector('a,pre')).toBeNull();
  });

  it('says it is building while streaming and hides unreadable UI source', async () => {
    expect((await render('```fauve-ui\n{"ui": [', true)).host.textContent).toContain(
      'Building the interface…',
    );
    TestBed.resetTestingModule();
    expect((await render('```fauve-app\n<p>', true)).host.textContent).toContain(
      'Writing the app…',
    );
    TestBed.resetTestingModule();
    const broken = await render('```fauve-ui\n{"ui": [');
    expect(broken.host.textContent).toContain('try again');
    expect(broken.host.querySelector('pre')).toBeNull();
    TestBed.resetTestingModule();
    const unreadable = await render('```fauve-ui\nnot json\n```');
    expect(unreadable.host.textContent).not.toContain('not json');
  });
});

describe('the interface pipes', () => {
  it('split a reply, list the videos of its words, and hide images its interface draws', () => {
    const text = [
      'Watch https://youtu.be/aaaaaaaaaaa',
      '```fauve-ui',
      '[{"type":"image","attachment":"out/chart.png"},{"type":"youtube","video":"bbbbbbbbbbb"}]',
      '```',
    ].join('\n');
    expect(new InterfacesPipe().transform(text).map((part) => part.kind)).toEqual([
      'markdown',
      'ui',
    ]);
    expect(new YoutubeLinksPipe().transform(text).map((video) => video.id)).toEqual([
      'aaaaaaaaaaa',
    ]);
    const file = (name: string, kind: 'image' | 'html'): MessageAttachment => ({
      id: `${kind}-${name}`,
      name,
      kind,
      size: 1,
      token: '0'.repeat(32),
    });
    const files = [
      file('chart.png', 'image'),
      file('other.png', 'image'),
      file('chart.png', 'html'),
    ];
    expect(
      new ListedAttachmentsPipe().transform(files, text).map((each) => each.kind + each.name),
    ).toEqual(['imageother.png', 'htmlchart.png']);
    expect(new ListedAttachmentsPipe().transform(files, 'plain')).toBe(files);
  });
});
