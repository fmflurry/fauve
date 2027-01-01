import { markerAppeared } from '../computer-image-check.mjs';
import assert from 'node:assert/strict';
function pageRegion(state) {
  const [x, y, w, h] = state.pages[0];
  const point = { x: Math.floor((x + w / 2) / 2) - 50, y: Math.floor((y + h / 2) / 2) - 60 };
  return { ...point, width: 100, height: 120 };
}
function pageNumber(state, region) {
  const cx = 2 * (region.x + region.width / 2),
    cy = 2 * (region.y + region.height / 2);
  return state.pages.findIndex(([x, y, w, h]) => cx > x && cx < x + w && cy > y && cy < y + h) + 1;
}
function grid(image, canvas) {
  const [x, y] = canvas.map((d) => Math.floor(d / 2));
  function brightness(dx, dy) {
    const pixel = 4 * ((y + Math.round(dy)) * image.width + x + Math.round(dx));
    return (image.data[pixel] + image.data[pixel + 1] + image.data[pixel + 2]) / 3;
  }
  const cols = Array.from({ length: 8 }, (_, i) =>
    Math.max(...Array.from({ length: 6 }, (_, k) => brightness(24 + 30.4 * i + k, 10))),
  );
  const rows = Array.from({ length: 11 }, (_, i) =>
    Math.max(...Array.from({ length: 6 }, (_, k) => brightness(6 + k, 41 + 12.5 * i))),
  );
  const indexes = (axis) => axis.flatMap((v, i) => (v >= 215 && v <= 243 ? [i] : []));
  const xs = indexes(cols),
    ys = indexes(rows);
  if (
    !xs.length ||
    !ys.length ||
    xs.at(-1) - xs[0] + 1 !== xs.length ||
    ys.at(-1) - ys[0] + 1 !== ys.length
  )
    return null;
  const cell = (i) => String.fromCharCode(65 + xs.at(i)) + (1 + ys.at(i));
  return cell(0) === cell(-1) ? cell(0) : cell(0) + ':' + cell(-1);
}
function delta(a, b, start, end) {
  const [left, top] = start.line;
  const x0 = Math.floor(left / 2) - 1,
    y0 = Math.floor(top / 2) - 1;
  const x1 = Math.ceil((left + Math.max(start.line[2], end.line[2])) / 2) + 3;
  const y1 = Math.ceil((top + Math.max(start.line[3], end.line[3])) / 2) + 1;
  let changed = 0,
    columns = 0;
  for (let x = x0; x < x1; x++) {
    let active = false;
    for (let y = y0; y < y1; y++) {
      const off = 4 * (y * a.width + x);
      if ([0, 1, 2].some((k) => Math.abs(a.data[off + k] - b.data[off + k]) > 28)) {
        changed++;
        active = true;
      }
    }
    if (active) columns++;
  }
  return { changed, columns };
}
export function ready(t, state, first) {
  assert.equal(first.width, 1280);
  assert.equal(first.height, 720);
  if (t.app === 'preview') {
    assert.equal(state.pages.length, t.expected.pages.length);
    const r = pageRegion(state);
    assert.equal(pageNumber(state, r), 1);
    const i = (r.x + r.y * first.width) * 4;
    assert.ok(
      t.expected.pages[0].every((v, k) => Math.abs(first.data[i + k] - v) <= 36),
      'start marker',
    );
  } else if (t.app === 'numbers') {
    assert.deepEqual(state.cells, ['D6_' + t.id.slice(-3)]);
    assert.equal(grid(first, state.canvas), 'D6');
  } else
    assert.ok(
      state.match &&
        state.pos === t.start &&
        state.selected === t.length &&
        state.line?.length === 4,
    );
}
export function score(t, start, end, before, returned, later) {
  if (returned && (returned.width !== 1280 || returned.height !== 720)) returned = null;
  if (t.app === 'preview') {
    const region = pageRegion(start);
    const page = pageNumber(end, region);
    const hit = (img) => markerAppeared(before, img, region, t.expected.rgb);
    return {
      page,
      correct: page === t.expected.page && hit(later),
      visible: !!returned && hit(returned),
    };
  }
  if (t.app === 'numbers') {
    const range = grid(later, end.canvas);
    const cell = t.expected.range.includes(':')
      ? end.cells.length === 0
      : end.cells.join() === t.expected.range + '_' + t.id.slice(-3);
    const seen = returned && grid(returned, end.canvas);
    return {
      range,
      seen,
      correct: range === t.expected.range && cell,
      visible: seen === t.expected.range,
    };
  }
  const correct = end.match && end.pos === t.finalStart && end.selected === t.finalLength;
  const change = delta(before, later, start, end);
  const stale = returned && delta(returned, later, start, end);
  return {
    correct,
    change,
    stale,
    visible: !!stale && change.columns >= 5 && change.changed >= 12 && stale.columns <= 2,
  };
}
