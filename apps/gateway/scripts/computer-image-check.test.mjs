import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { markerAppeared } from './computer-image-check.mjs';
import { score } from './mac-benchmark/judge.mjs';

const color = [24, 190, 110];
const field = { x: 4, y: 3, width: 80, height: 24 };
function frame(paint) {
  const img = new PNG({ width: 90, height: 60 });
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const rgb = paint(x - field.x, y - field.y) || [40, 35, 50];
      img.data.set([...rgb, 255].slice(0, 4), 4 * (img.width * y + x));
    }
  }
  return PNG.sync.read(PNG.sync.write(img));
}
const empty = frame(() => false);
const filled = frame((x, y) => x >= 0 && x < 80 && y >= 0 && y < 24 && color);

test('a dark label can cover the entire center scanline', () => {
  const labeled = frame(
    (x, y) => x >= 0 && x < 80 && y >= 0 && y < 24 && (y < 10 || y >= 15) && [32, 176, 112],
  );
  assert.ok(markerAppeared(empty, labeled, field, color));
  assert.ok(markerAppeared(empty, filled, field, color));
});

test('rejects stale, partial, off-target and transparent fields', () => {
  assert.equal(markerAppeared(filled, filled, field, color), false);
  for (const paint of [
    (x, y) => y === 12 && color,
    (x, y) => y >= 26 && color,
    (x) => x < 70 && color,
    (x, y) => y > 5 && color,
    () => [...color, 0],
    () => [10, 90, 90],
  ])
    assert.equal(markerAppeared(empty, frame(paint), field, color), false);
});

test('invalid input cannot silently shrink the check', () => {
  for (const delta of [{ x: -1 }, { y: 44 }, { width: 0 }, { height: 1 }, { x: 0.5 }]) {
    assert.equal(markerAppeared(empty, filled, { ...field, ...delta }, color), false);
  }
  for (const bad of [
    null,
    { ...filled, width: 91 },
    { ...filled, data: filled.data.subarray(4) },
    frame(() => false),
  ]) {
    assert.equal(markerAppeared(empty, bad, field, color), false);
  }
  assert.equal(markerAppeared(empty, filled, field, [24, 190, NaN]), false);
});

function desktop(red = 255, green = 255, blue = 255) {
  const img = new PNG({ width: 1280, height: 720 });
  img.data.fill(new Uint8Array([red, green, blue, 255]));
  return img;
}

test('a PDF needs both the expected page and the returned marker', () => {
  const task = { app: 'preview', expected: { page: 2, rgb: color } };
  const page1 = [100, 100, 650, 800],
    page2 = [100, 920, 650, 800];
  const start = { pages: [page1, page2] },
    end = { pages: [[100, -720, 650, 800], page1] };
  const initial = desktop(),
    current = desktop(...color);
  assert.deepEqual(score(task, start, end, initial, current, current), {
    page: 2,
    correct: true,
    visible: true,
  });
  assert.equal(score(task, start, start, initial, current, current).correct, false);
  assert.equal(score(task, start, end, initial, initial, current).visible, false);
  assert.equal(score(task, start, end, initial, null, current).visible, false);
});

test('a correct editor value cannot certify an earlier image or an incomplete selection', () => {
  const task = { app: 'text', finalStart: 4, finalLength: 3 };
  const state = { line: [48, 84, 310, 32], match: true, pos: 4, selected: 3 };
  const initial = desktop(),
    current = desktop(210, 144, 122);
  assert.equal(score(task, state, state, initial, current, current).visible, true);
  assert.equal(score(task, state, state, initial, initial, current).visible, false);
  assert.equal(
    score(task, state, { ...state, selected: 1 }, initial, current, current).correct,
    false,
  );
  assert.equal(score(task, state, state, current, current, current).visible, false);
});

test('a spreadsheet pass requires the selected headers and the right single-cell value', () => {
  const task = { app: 'numbers', id: 'case-315', expected: { range: 'D6' } };
  const state = { canvas: [0, 0, 989, 1068], cells: ['D6_315'] };
  const initial = desktop(),
    current = desktop();
  for (let i = 0; i < 6; i++) {
    for (const [x, y] of [
      [115 + i, 10],
      [6 + i, 104],
    ]) {
      current.data.set([232, 232, 232, 255], 4 * (1280 * y + x));
    }
  }
  assert.equal(score(task, state, state, initial, current, current).correct, true);
  assert.equal(score(task, state, state, initial, initial, current).visible, false);
  assert.equal(
    score(task, state, { ...state, cells: ['E6_315'] }, initial, current, current).correct,
    false,
  );
});
