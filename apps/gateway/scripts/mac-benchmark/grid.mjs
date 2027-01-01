import { randomInt } from 'node:crypto';

const address = (column, row) => String.fromCharCode(64 + column) + row;
const choose = (a, b) => (randomInt(2) ? a : b);

function shuffled(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const previous = items[i];
    items[i] = items[j];
    items[j] = previous;
  }
  return items;
}

function expected(actions) {
  let column = 4;
  let row = 6;
  let anchorColumn = column;
  let anchorRow = row;
  for (const { key, modifiers } of actions) {
    if (key === 'Up') row--;
    if (key === 'Down') row++;
    if (key === 'Left') column--;
    if (key === 'Right') column++;
    if (!modifiers) {
      anchorColumn = column;
      anchorRow = row;
    }
  }
  const first = address(Math.min(anchorColumn, column), Math.min(anchorRow, row));
  const last = address(Math.max(anchorColumn, column), Math.max(anchorRow, row));
  return {
    anchor: address(anchorColumn, anchorRow),
    focus: address(column, row),
    range: first === last ? first : first + ':' + last,
    rows: Math.abs(row - anchorRow) + 1,
    columns: Math.abs(column - anchorColumn) + 1,
  };
}

function makeCase(pattern) {
  const horizontal = choose('Left', 'Right');
  const vertical = choose('Up', 'Down');
  const horizontalLimit = horizontal === 'Left' ? 2 : 4;
  const repeat = (key, count) => Array(count).fill(key);
  function bothAxes(length, maxHorizontal) {
    const width = randomInt(1, Math.min(maxHorizontal, length - 1) + 1);
    return shuffled([...repeat(horizontal, width), ...repeat(vertical, length - width)]);
  }

  let move = [];
  let extend = [];
  switch (pattern) {
    case 'line': {
      const key = choose(horizontal, vertical);
      move = repeat(key, randomInt(2, key === horizontal ? horizontalLimit + 1 : 5));
      break;
    }
    case 'turn':
      move = bothAxes(randomInt(2, 6), horizontalLimit);
      break;
    case 'row':
      move = repeat(vertical, randomInt(1, 3));
      extend = repeat(horizontal, randomInt(1, Math.min(horizontalLimit, 3) + 1));
      break;
    case 'column':
      move = repeat(horizontal, randomInt(1, 3));
      extend = repeat(vertical, randomInt(1, 4));
      break;
    case 'rectangle':
      extend = bothAxes(randomInt(2, 6), horizontalLimit);
      break;
    case 'offset': {
      const key = choose(horizontal, vertical);
      move = [key];
      extend = bothAxes(randomInt(2, 5), horizontalLimit - Number(key === horizontal));
      break;
    }
  }

  const actions = [
    ...move.map((key) => ({ kind: 'key', key })),
    ...extend.map((key) => ({ kind: 'key', key, modifiers: ['shift'] })),
  ];
  return {
    id: 'grid-' + pattern + '-' + randomInt(100, 1000),
    actions,
    expected: expected(actions),
  };
}

export function draw() {
  return shuffled(['line', 'turn', 'row', 'column', 'rectangle', 'offset'].map(makeCase));
}

export function csv(caseData) {
  const suffix = caseData.id.slice(-3);
  return (
    Array.from({ length: 11 }, (_, r) =>
      Array.from({ length: 8 }, (_, c) => address(c + 1, r + 1) + '_' + suffix).join(','),
    ).join('\r\n') + '\r\n'
  );
}
