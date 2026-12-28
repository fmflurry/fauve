import { describe, expect, it } from 'vitest';
import { parseUiSpec, type UiNode, type UiValue } from '@fauve/shared';
import {
  bars,
  cell,
  chartSummary,
  columns,
  drawnState,
  effects,
  externalUrl,
  mailLinksOf,
  linePoints,
  list,
  numberProp,
  options,
  pickedIndex,
  shown,
  text,
  toggled,
  tone,
} from './ui-view';

const node = (type: UiNode['type'], props: Record<string, UiValue>): UiNode => ({
  type,
  props,
  children: [],
});

describe('ui-view', () => {
  it('reads props through their expressions', () => {
    const stat = node('stat', { value: '{seats * 2}', tone: 'good', max: 'x' });
    expect(text(stat, 'value', { seats: 4 })).toBe('8');
    expect(numberProp(stat, 'value', { seats: 4 }, 0)).toBe(8);
    expect(numberProp(stat, 'max', {}, 7)).toBe(7);
    expect(numberProp(stat, 'missing', {}, 3)).toBe(3);
    expect(tone(stat, {})).toBe('tone-good');
    expect(tone(node('badge', { tone: 'rainbow' }), {})).toBe('');
  });

  it('hides a component while visible is false', () => {
    expect(shown(node('text', {}), {})).toBe(true);
    expect(shown(node('text', { visible: '{n > 2}' }), { n: 1 })).toBe(false);
    expect(shown(node('text', { visible: '{items}' }), { items: [] })).toBe(false);
    expect(shown(node('text', { visible: 'n > 2' }), { n: 1 })).toBe(false);
    expect(shown(node('text', { visible: 'n > 2' }), { n: 3 })).toBe(true);
    expect(shown(node('text', { visible: 'not a condition' }), {})).toBe(true);
  });

  it('shows only the matching line of the bronchiolitis card', () => {
    const spec = parseUiSpec(`{
      "title": "Bronchiolite — tri rapide",
      "state": {"flags": [], "age": 6},
      "ui": [
        {"type": "number", "bind": "age", "label": "Âge en mois", "min": 0, "max": 24},
        {"type": "choice", "bind": "flags", "label": "Ce que tu vois", "multiple": true,
         "options": ["Pauses respiratoires / malaises", "Lèvres ou bouche bleutées"]},
        {"type": "text", "visible": "len(flags) > 0", "tone": "bad",
         "text": "Un seul de ces signes → **appelle le 15** (ou le 116 117 si tu hésites)."},
        {"type": "text", "visible": "len(flags) == 0 && age < 3", "tone": "warn",
         "text": "Aucun signe grave, mais **moins de 3 mois** : fais voir par un médecin rapidement."},
        {"type": "text", "visible": "len(flags) == 0 && age >= 3", "tone": "good",
         "text": "Pas de signe d'alerte : lavage de nez, hydratation fractionnée, surveillance 2×/jour."}
      ]
    }`);
    expect(spec).not.toBeNull();
    if (spec === null) {
      return;
    }
    const scope = { ...spec.state, age: 32, flags: ['Pauses respiratoires / malaises'] };
    const lines = spec.nodes.filter((each) => each.type === 'text' && shown(each, scope));
    expect(lines.map((line) => line.props['tone'])).toEqual(['bad']);
    expect(lines[0]?.props['text']).toContain('appelle le 15');
  });

  it('reads options as plain values or label and value pairs', () => {
    const choice = node('choice', {
      options: ['S', { label: 'Large ({n})', value: 'L' }, { value: 3 }],
    });
    expect(options(choice, { n: 2 })).toEqual([
      { label: 'S', value: 'S' },
      { label: 'Large (2)', value: 'L' },
      { label: '3', value: 3 },
    ]);
    expect(list(node('list', { items: 'nope' }), 'items', {})).toEqual([]);
  });

  it('finds the picked option, and none while nothing is picked', () => {
    const plans = options(node('select', { options: ['basic', 'pro'] }), {});
    expect(pickedIndex(plans, 'pro')).toBe(1);
    expect(pickedIndex(plans, null)).toBe(-1);
    expect(pickedIndex(plans, '')).toBe(-1);
    const own = options(
      node('select', { options: [{ label: 'Pick one', value: '' }, 'basic'] }),
      {},
    );
    expect(pickedIndex(own, null)).toBe(0);
  });

  it('fills table cells from fields, positions, or row expressions', () => {
    const table = node('table', {
      columns: ['name', { label: 'Total', value: '{item.price * qty}' }, { key: 'price' }],
    });
    const cols = columns(table, {});
    expect(cols.map((column) => column.label)).toEqual(['name', 'Total', 'price']);
    const row = { name: 'Tea', price: 3 };
    expect(cols.map((column, at) => cell(column, row, 0, at, { qty: 2 }))).toEqual([
      'Tea',
      '6',
      '3',
    ]);
    expect(cell(cols[0]!, ['Coffee', 'x'], 0, 0, {})).toBe('Coffee');
    expect(cell(cols[0]!, 5, 0, 0, {})).toBe('');
  });

  it('accepts simple row bindings, preserving exact keys and ignoring inherited properties', () => {
    const row = { price: 2, 'item.price': 3, name: 'Tea' };
    const cols = columns(
      node('table', {
        columns: ['item.name', 'item.price', { field: 'price' }, "item['name']", 'item.toString'],
      }),
      {},
    );
    expect(cols.map((column, at) => cell(column, row, 0, at, {}))).toEqual([
      'Tea',
      '3',
      '2',
      'Tea',
      '',
    ]);
  });

  it('scales chart points against the top value', () => {
    const chart = node('chart', { data: '{range(1, 4)}', label: 'M{item}', value: '{item * 10}' });
    const points = bars(chart, {});
    expect(points).toEqual([
      { label: 'M1', value: 10, share: 1 / 3 },
      { label: 'M2', value: 20, share: 2 / 3 },
      { label: 'M3', value: 30, share: 1 },
    ]);
    expect(chartSummary(points, '€')).toBe('M1: 10€, M2: 20€, M3: 30€');
    expect(linePoints(points)).toBe('0.00,26.33 50.00,13.67 100.00,1.00');
    expect(linePoints([])).toBe('');
    expect(
      bars(node('chart', { data: [{ label: 'a', value: 'x' }, 4], max: 8 }), {}).map(
        (point) => point.share,
      ),
    ).toEqual([0, 0.5]);
  });

  it('applies state changes before the send that reads them', () => {
    const steps = effects(
      [{ set: { seats: '{seats + 1}', 'bad name': 1 } }, { send: 'Order {seats} seats' }],
      { seats: 2 },
    );
    expect(steps).toEqual([
      { kind: 'set', values: { seats: 3 } },
      { kind: 'send', text: 'Order 3 seats' },
    ]);
  });

  it('chains set steps, each seeing the ones before', () => {
    expect(effects([{ set: { n: '{n + 1}' } }, { set: { n: '{n + 1}' } }], { n: 1 })).toEqual([
      { kind: 'set', values: { n: 3 } },
    ]);
  });

  it('copies and opens only web links, and skips empty actions', () => {
    expect(effects({ copy: 'code {n}', open: 'https://example.com/{n}' }, { n: 7 })).toEqual([
      { kind: 'copy', text: 'code 7' },
      { kind: 'open', url: 'https://example.com/7' },
    ]);
    expect(effects({ open: 'javascript:alert(1)', send: '  ' }, {})).toEqual([]);
    expect(effects(undefined, {})).toEqual([]);
    expect(effects({ send: 'x'.repeat(9000) }, {})).toEqual([]);
    expect(externalUrl('file:///etc/passwd')).toBe(null);
    expect(externalUrl('not a url')).toBe(null);
  });

  it('opens a tel: link to dial, and never a dangerous scheme', () => {
    expect(externalUrl('tel:+33 6 12 34 56 78')).toBe('tel:+33612345678');
    expect(effects({ open: 'tel:+33612345678' }, {})).toEqual([
      { kind: 'open', url: 'tel:+33612345678' },
    ]);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///x', 'tel:abc']) {
      expect(externalUrl(bad)).toBe(null);
    }
  });

  it('opens a mail app link, and a flagged email as the device opens it (ADR 0260)', () => {
    const id = 'AM0PR02MB1@AM0PR02MB1.eurprd02.prod.outlook.com';
    const web = 'https://outlook.office.com/mail/deeplink/read/AAMkAD%3D';
    expect(externalUrl('mailto:a@b.co?subject=Hi')).toBe('mailto:a@b.co?subject=Hi');
    expect(externalUrl(`message:<${id}>`)).toBe(`message:%3C${id}%3E`);
    expect(externalUrl('ms-outlook://emails')).toBe('ms-outlook://emails');
    for (const bad of ['mailto:javascript:x', 'message:javascript:x', 'ms-outlook:javascript:x']) {
      expect(externalUrl(bad)).toBe(null);
    }
    const scope = { mail: { messageId: `<${id}>`, webLink: web }, msg: id };
    expect(effects({ 'open-mail': '{mail}' }, scope, 'other')).toEqual([
      { kind: 'open', url: web },
    ]);
    expect(effects({ 'open-mail': { messageId: '{msg}' } }, scope, 'apple')).toEqual([
      { kind: 'open', url: `message:%3C${id}%3E` },
    ]);
    expect(effects({ 'open-mail': { messageId: id } }, {})).toEqual([]);
    expect(effects({ 'open-mail': { webLink: 'javascript:alert(1)' } }, {}, 'apple')).toEqual([]);
    expect(mailLinksOf({ messageId: id, webLink: web }, {}, 'apple')).toEqual({
      primary: web,
      appleMail: `message:%3C${id}%3E`,
    });
    expect(mailLinksOf({ messageId: id, webLink: web }, {}, 'other')).toEqual({
      primary: web,
      appleMail: null,
    });
    expect(mailLinksOf({ messageId: id }, {}, 'other')).toBe(null);
    expect(mailLinksOf(undefined, {}, 'apple')).toBe(null);
  });

  it('adds or removes a picked value from a list', () => {
    expect(toggled(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggled(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggled(null, 'a')).toEqual(['a']);
  });
});

describe('lists written out in a block', () => {
  it('fill in the expressions of their items, and leave column templates for each row', () => {
    const chart = node('chart', {
      data: [
        { label: 'Basic', value: '{seats * 9}' },
        { label: 'Pro', value: '{seats * 29}' },
      ],
    });
    expect(bars(chart, { seats: 2 }).map((point) => point.value)).toEqual([18, 58]);
    expect(list(node('list', { items: ['{n} left', ['{n}']] }), 'items', { n: 3 })).toEqual([
      '3 left',
      [3],
    ]);
    const table = node('table', { columns: [{ label: 'x', value: '{item * 2}' }], rows: [1] });
    expect(columns(table, {})[0]?.value).toBe('{item * 2}');
  });
});

describe('the values a form is drawn with (ADR 0354)', () => {
  const drawn = (ui: readonly object[], state: Record<string, UiValue> = {}) => {
    const spec = parseUiSpec(JSON.stringify({ ui }));
    return drawnState(spec?.nodes ?? [], state);
  };

  it('starts a switch off and a slider at its lowest value', () => {
    expect(
      drawn([
        { type: 'toggle', bind: 'agreed' },
        { type: 'row', children: [{ type: 'slider', bind: 'guests', min: 2 }] },
        { type: 'slider', bind: 'nights' },
        { type: 'slider', bind: 'odd', min: 'many' },
        { type: 'toggle' },
      ]),
    ).toEqual({ agreed: false, guests: 2, nights: 0, odd: 0 });
  });

  it('leaves every other empty field empty', () => {
    const state = { name: '' };
    const scope = drawn(
      [
        { type: 'input', bind: 'name' },
        { type: 'number', bind: 'age', min: 18 },
        { type: 'select', bind: 'plan', options: ['a', 'b'] },
        { type: 'choice', bind: 'days', options: ['a', 'b'] },
      ],
      state,
    );
    expect(scope).toBe(state);
  });

  it('keeps what the owner or the golem chose, and fills in what was emptied', () => {
    const state = { agreed: true, guests: 7, nights: '', pets: null };
    expect(
      drawn(
        [
          { type: 'toggle', bind: 'agreed' },
          { type: 'slider', bind: 'guests', min: 2 },
          { type: 'slider', bind: 'nights', min: 1 },
          { type: 'toggle', bind: 'pets' },
        ],
        state,
      ),
    ).toEqual({ agreed: true, guests: 7, nights: 1, pets: false });
    expect(state).toEqual({ agreed: true, guests: 7, nights: '', pets: null });
  });

  it('gives nothing to a control that is not on screen', () => {
    const ui = [
      { type: 'toggle', bind: 'gift' },
      {
        type: 'box',
        visible: '{gift}',
        children: [
          { type: 'slider', bind: 'wraps', min: 1 },
          { type: 'toggle', bind: 'card' },
        ],
      },
    ];
    expect(drawn(ui)).toEqual({ gift: false });
    expect(drawn(ui, { gift: true })).toEqual({ gift: true, wraps: 1, card: false });
  });

  it('reads the item a slider is repeated for', () => {
    expect(
      drawn([
        {
          type: 'each',
          items: [{ min: 3 }, { min: 6 }],
          children: [{ type: 'slider', bind: 'beds', min: '{item.min}' }],
        },
      ]),
    ).toEqual({ beds: 3 });
  });

  it('gives the same values whatever the order of the controls', () => {
    const ui = [
      { type: 'slider', bind: 'c', min: '{b + 1}' },
      { type: 'toggle', bind: 'late', visible: '{c > 3}' },
      { type: 'slider', bind: 'b', min: '{a + 1}' },
      { type: 'slider', bind: 'a', min: 2 },
    ];
    expect(drawn(ui)).toEqual({ a: 2, b: 3, c: 4, late: false });
    expect(drawn([...ui].reverse())).toEqual({ a: 2, b: 3, c: 4, late: false });
  });

  it('leaves a value that never settles empty, and keeps the others', () => {
    expect(
      drawn([
        { type: 'toggle', bind: 'agreed' },
        { type: 'toggle', bind: 'once', visible: "{once == ''}" },
        { type: 'slider', bind: 'up', min: '{down + 1}' },
        { type: 'slider', bind: 'down', min: '{up + 1}' },
      ]),
    ).toEqual({ agreed: false });
  });

  it('takes a name every object has for a name like any other', () => {
    const scope = drawn([
      { type: 'toggle', bind: 'constructor' },
      { type: 'toggle', bind: '__proto__' },
    ]);
    expect(Object.entries(scope)).toEqual([
      ['constructor', false],
      ['__proto__', false],
    ]);
    expect(Object.getPrototypeOf(scope)).toBe(Object.prototype);
  });
});
