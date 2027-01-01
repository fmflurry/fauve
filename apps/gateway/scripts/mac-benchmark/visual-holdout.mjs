import { randomBytes, randomInt } from 'node:crypto';

const glyphs = [
  '111101101101111',
  '010110010010111',
  '111001111100111',
  '111001111001111',
  '101101111001001',
  '111100111001111',
  '111100111101111',
  '111001010010010',
  '111101111101111',
  '111101111001111',
  '010101111101101',
  '110101110101110',
  '111100100100111',
  '110101101101110',
  '111100110100111',
  '111100110100100',
];

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

function paint(frame, rect, rgb, alpha = 255) {
  const { x, y, width, height } = rect;
  const row = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) row.set([...rgb, alpha], i * 4);
  for (let j = y; j < y + height; j++) frame.data.set(row, 4 * (j * frame.width + x));
}

function label(frame, rect, background) {
  const ink = background[0] * 3 + background[1] * 6 + background[2] > 1370 ? 18 : 245;
  const scale = (randomInt(35, 57) * rect.height) / 500;
  const startX = rect.x + randomInt(3, 10) + 0.35;
  const startY = rect.y + (rect.height - 5 * scale) / 2;
  const count = Math.min(
    randomInt(3, 10),
    Math.floor((rect.x + rect.width - startX - 2) / (4 * scale)),
  );
  for (let i = 0; i < count; i++) {
    const glyph = glyphs[randomInt(glyphs.length)];
    for (let k = 0; k < glyph.length; k++) {
      if (glyph[k] === '0') continue;
      const x0 = startX + (i * 4 + (k % 3)) * scale;
      const y0 = startY + Math.floor(k / 3) * scale;
      for (let y = Math.floor(y0); y < y0 + scale; y++) {
        const dy = Math.min(y + 1, y0 + scale) - Math.max(y, y0);
        for (let x = Math.floor(x0); x < x0 + scale; x++) {
          const dx = Math.min(x + 1, x0 + scale) - Math.max(x, x0);
          const index = 4 * (y * frame.width + x);
          for (let c = 0; c < 3; c++) {
            frame.data[index + c] += Math.round((ink - frame.data[index + c]) * dx * dy);
          }
        }
      }
    }
  }
}

function sample(kind) {
  const rgb = shuffle([randomInt(5, 65), randomInt(82, 181), randomInt(204, 251)]);
  const wrong = rgb.map((v) => 255 - v);
  const plain = randomInt(2) ? [34, 37, 48] : [246, 245, 240];
  const region = {
    x: randomInt(5, 30),
    y: randomInt(6, 28),
    width: randomInt(90, 169),
    height: randomInt(22, 45),
  };
  const neighbor = { ...region, x: region.x + region.width + randomInt(7, 19) };
  const width = neighbor.x + neighbor.width + randomInt(6, 25);
  const height = region.y + region.height + randomInt(7, 31);
  if (randomInt(2)) [region.x, neighbor.x] = [neighbor.x, region.x];
  const before = { width, height, data: new Uint8Array(width * height * 4) };
  paint(before, { x: 0, y: 0, width, height }, [120, 122, 129]);
  const prior = kind === 'stale' || kind === 'retyped' ? rgb : kind === 'replaced' ? wrong : plain;
  paint(before, region, prior);
  if (kind !== 'empty') label(before, region, prior);
  paint(before, neighbor, kind === 'duplicate' ? rgb : plain);
  const after = { width, height, data: before.data.slice() };
  if (kind === 'stale' || kind === 'misplaced') {
    paint(after, neighbor, rgb);
    label(after, neighbor, rgb);
  } else {
    const next = kind === 'wrong' ? wrong : rgb;
    paint(after, region, next);
    label(after, region, next);
    const { x, y, width: w, height: h } = region;
    if (kind === 'horizontal') {
      paint(after, { ...region, height: Math.ceil(h * 0.65) }, plain);
    } else if (kind === 'vertical') {
      const offset = Math.floor(w * 0.35);
      paint(after, { ...region, x: x + offset, width: w - offset }, plain);
    } else if (kind === 'striped') {
      for (let j = 0; j < h; j += 3) {
        paint(after, { ...region, y: y + j, height: Math.min(2, h - j) }, plain);
      }
    } else if (kind === 'missing') {
      paint(after, { ...region, x: x + 2, y: y + 2, width: w - 4, height: h - 4 }, rgb, 0);
    } else if (kind === 'transparent') {
      paint(after, region, rgb, 0);
    }
  }
  const expected = ['empty', 'typed', 'duplicate', 'replaced'].includes(kind);
  return { id: randomBytes(10).toString('hex'), before, after, region, rgb, expected };
}

export function draw() {
  const kinds = [
    'empty',
    'typed',
    'duplicate',
    'replaced',
    'stale',
    'retyped',
    'misplaced',
    'wrong',
    'horizontal',
    'vertical',
    'striped',
    'missing',
    'transparent',
  ];
  return shuffle(Array.from({ length: 8 }, () => kinds).flat()).map(sample);
}
