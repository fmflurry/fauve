import { describe, expect, it } from 'vitest';
import { parseBotStreamEvent } from './events.js';
import {
  emptyInk,
  parseCreateSketchRequest,
  parseSendSketchRequest,
  parseSketch,
  parseSketchInk,
  parseSketchList,
  parseUpdateSketchRequest,
  sketchPointsMax,
  sketchTag,
  sketchWorldMax,
  taggedSketchTitles,
} from './sketches.js';

const png = 'iVBORw0KGgo=';
const ink = {
  width: 800,
  height: 600,
  strokes: [
    {
      colour: '#1f2937',
      erase: false,
      points: [
        [10, 12.5, 2.4],
        [14, 18, 3.1],
      ],
    },
  ],
};

const summary = {
  id: 's1',
  title: 'Checkout flow',
  boardId: null,
  boardName: null,
  cardId: null,
  cardTitle: null,
  screenshotId: 'p1',
  mode: null,
  golemId: null,
  diagram: '',
  createdAt: '2026-11-26T09:00:00.000Z',
  updatedAt: '2026-11-26T09:00:00.000Z',
};

describe('sketch requests', () => {
  it('takes a new sketch with no board and no card', () => {
    const parsed = parseCreateSketchRequest({ title: ' Checkout flow ', ink, imagePng: png });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.title).toBe('Checkout flow');
    expect(
      parseCreateSketchRequest({ title: 'Flow', ink, imagePng: png, boardId: 'b1', cardId: 'c1' })
        .success,
    ).toBe(true);
    expect(
      parseCreateSketchRequest({ title: 'Flow', ink, imagePng: png, boardId: null, cardId: null })
        .success,
    ).toBe(true);
  });

  it('refuses a sketch with no title, a line break, a bad picture, or an unknown key', () => {
    expect(parseCreateSketchRequest({ title: '  ', ink, imagePng: png }).success).toBe(false);
    expect(parseCreateSketchRequest({ title: 'Flow\u202e', ink, imagePng: png }).data?.title).toBe(
      'Flow',
    );
    expect(parseCreateSketchRequest({ title: 'Fl\now', ink, imagePng: png }).success).toBe(false);
    expect(parseCreateSketchRequest({ title: 'x'.repeat(61), ink, imagePng: png }).success).toBe(
      false,
    );
    expect(parseCreateSketchRequest({ title: 'Flow', ink, imagePng: 'not base64!' }).success).toBe(
      false,
    );
    expect(parseCreateSketchRequest({ title: 'Flow', ink }).success).toBe(false);
    expect(
      parseCreateSketchRequest({ title: 'Flow', ink, imagePng: png, owner: 'x' }).success,
    ).toBe(false);
  });

  it('refuses ink that is not strokes of points, or that holds too many points', () => {
    const withStroke = (stroke: unknown) =>
      parseCreateSketchRequest({
        title: 'Flow',
        imagePng: png,
        ink: { ...ink, strokes: [stroke] },
      }).success;
    expect(withStroke({ colour: 'red', erase: false, points: [[1, 2, 3]] })).toBe(false);
    expect(withStroke({ colour: '#1f2937', erase: false, points: [] })).toBe(false);
    expect(withStroke({ colour: '#1f2937', erase: false, points: [[1, 2]] })).toBe(false);
    expect(withStroke({ colour: '#1f2937', erase: false, points: [[1, Number.NaN, 2]] })).toBe(
      false,
    );
    const point = [1, 2, 2];
    const crowded = Array.from({ length: 16 }, () => ({
      colour: '#1f2937',
      erase: false,
      points: Array.from({ length: sketchPointsMax / 15 }, () => point),
    }));
    expect(
      parseCreateSketchRequest({ title: 'Flow', imagePng: png, ink: { ...ink, strokes: crowded } })
        .success,
    ).toBe(false);
  });

  it('takes a partial update, and new ink only with its picture', () => {
    expect(parseUpdateSketchRequest({ title: 'Renamed' }).success).toBe(true);
    expect(parseUpdateSketchRequest({ boardId: null }).success).toBe(true);
    expect(parseUpdateSketchRequest({ cardId: 'c1' }).success).toBe(true);
    expect(parseUpdateSketchRequest({ ink, imagePng: png }).success).toBe(true);
    expect(parseUpdateSketchRequest({}).success).toBe(false);
    expect(parseUpdateSketchRequest({ ink }).success).toBe(false);
    expect(parseUpdateSketchRequest({ imagePng: png }).success).toBe(false);
  });

  it('takes a send to a golem with a mode and an optional note', () => {
    expect(parseSendSketchRequest({ golemId: 'g1', mode: 'diagram' }).success).toBe(true);
    expect(parseSendSketchRequest({ golemId: 'g1', mode: 'cards', note: 'risks' }).success).toBe(
      true,
    );
    expect(parseSendSketchRequest({ golemId: 'g1', mode: 'poster' }).success).toBe(false);
    expect(parseSendSketchRequest({ mode: 'cards' }).success).toBe(false);
  });
});

describe('board shapes', () => {
  const shapes = [
    { kind: 'rect', colour: '#1d4ed8', width: 4, from: [-1200, -40], to: [300, 220] },
    { kind: 'ellipse', colour: '#b91c1c', width: 2, from: [0, 0], to: [90, 90] },
    { kind: 'line', colour: '#1f2937', width: 2, from: [5, 5], to: [500_000, 5] },
    { kind: 'arrow', colour: '#15803d', width: 8, from: [10, 10], to: [-300, 40] },
    { kind: 'text', colour: '#1f2937', size: 24, from: [40, 60], text: 'Pay\nthen ship' },
  ];

  it('takes shapes in world units, far past the old page', () => {
    const parsed = parseCreateSketchRequest({
      title: 'Board',
      ink: { ...ink, shapes },
      imagePng: png,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.ink.shapes).toEqual(shapes);
  });

  it('still reads ink stored before shapes, with no shapes key', () => {
    const parsed = parseSketchInk(ink);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.shapes).toBeUndefined();
  });

  it('refuses a shape of no known kind, an empty text, or a point past the world', () => {
    const bad = [
      { kind: 'star', colour: '#1f2937', width: 2, from: [0, 0], to: [1, 1] },
      { kind: 'text', colour: '#1f2937', size: 24, from: [0, 0], text: '' },
      { kind: 'text', colour: '#1f2937', size: 24, from: [0, 0], text: '\u202e\u200b' },
      { kind: 'rect', colour: '#1f2937', width: 2, from: [0, 0], to: [sketchWorldMax + 1, 1] },
      { kind: 'rect', colour: 'red', width: 2, from: [0, 0], to: [1, 1] },
    ];
    for (const shape of bad) {
      expect(parseSketchInk({ ...ink, shapes: [shape] }).success).toBe(false);
    }
  });
});

describe('sketch answers', () => {
  it('reads the list without ink and one sketch with it', () => {
    expect(parseSketchList({ sketches: [summary] })).toEqual({
      success: true,
      data: { sketches: [summary] },
    });
    const full = { ...summary, ink, baseScreenshotId: null };
    expect(parseSketch(full)).toEqual({ success: true, data: full });
    expect(parseSketch(summary).success).toBe(false);
    expect(parseSketchList({ sketches: [{ ...summary, mode: 'poster' }] }).success).toBe(false);
  });

  it('starts a page with no ink', () => {
    expect(emptyInk).toEqual({ width: 0, height: 0, strokes: [] });
  });
});

describe('sketch tags', () => {
  const titles = ['Checkout', 'Checkout flow', 'API → DB'];

  it('writes a tag as @sketch/ and the title', () => {
    expect(sketchTag('Checkout flow')).toBe('@sketch/Checkout flow');
  });

  it('finds each tagged title once, the longest title first, in any case', () => {
    expect(
      taggedSketchTitles(
        'Look at @sketch/checkout flow, then @sketch/API → DB and @sketch/Checkout flow again',
        titles,
      ),
    ).toEqual(['Checkout flow', 'API → DB']);
    expect(taggedSketchTitles('see @sketch/Checkout.', titles)).toEqual(['Checkout']);
  });

  it('leaves a title that is not known, a longer word, and an address alone', () => {
    expect(taggedSketchTitles('@sketch/Unknown and @sketch/Checkouts', titles)).toEqual([]);
    expect(taggedSketchTitles('mail me@sketch/Checkout', titles)).toEqual([]);
    expect(taggedSketchTitles('@Checkout', titles)).toEqual([]);
  });
});

describe('sketch.changed event', () => {
  it('parses on the live stream', () => {
    expect(parseBotStreamEvent({ type: 'sketch.changed' })).toEqual({
      success: true,
      data: { type: 'sketch.changed' },
    });
  });
});
