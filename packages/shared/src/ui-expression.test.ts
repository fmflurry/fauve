import { describe, expect, it } from 'vitest';
import {
  UiExpressionError,
  display,
  evaluate,
  resolve,
  uiListMax,
  uiNumber,
  uiTextMax,
} from './ui-expression.js';

describe('evaluate', () => {
  it('computes arithmetic over state with the usual precedence', () => {
    expect(evaluate('seats * 29 + 1', { seats: 8 })).toBe(233);
    expect(evaluate('(seats + 2) * 3', { seats: 1 })).toBe(9);
    expect(evaluate('-a % 4', { a: 10 })).toBe(-2);
    expect(evaluate('10 / 4', {})).toBe(2.5);
  });

  it('joins text with + when either side is text', () => {
    expect(evaluate("'Total: ' + n", { n: 3 })).toBe('Total: 3');
    expect(evaluate('"a\\"b" + 1', {})).toBe('a"b1');
  });

  it('compares, negates, and picks with a ternary', () => {
    expect(evaluate('a >= 3 && b != "x" ? "yes" : "no"', { a: 3, b: 'y' })).toBe('yes');
    expect(evaluate('a < 2 || b', { a: 5, b: 0 })).toBe(0);
    expect(evaluate('!flag', { flag: [] })).toBe(true);
    expect(evaluate('"b" > "a"', {})).toBe(true);
    expect(evaluate('a == null', {})).toBe(true);
    expect(evaluate('a === 1 && b !== 1 && c <= 2', { a: 1, b: 2, c: 2 })).toBe(true);
  });

  it('counts a field nobody filled as empty, untouched or cleared', () => {
    for (const scope of [{}, { name: null }, { name: '' }]) {
      expect(evaluate("name == ''", scope)).toBe(true);
      expect(evaluate("'' === name", scope)).toBe(true);
      expect(evaluate('name == null', scope)).toBe(true);
      expect(evaluate("name != ''", scope)).toBe(false);
      expect(evaluate('name !== null', scope)).toBe(false);
    }
    expect(evaluate("name == '' || name == null", { name: 'Ada' })).toBe(false);
    expect(evaluate("name == ''", { name: ' ' })).toBe(false);
  });

  it('counts a list with nothing left in it as empty', () => {
    expect(evaluate("tags == ''", { tags: [] })).toBe(true);
    expect(evaluate('tags == []', { tags: [] })).toBe(true);
    expect(evaluate("tags != ''", { tags: ['a'] })).toBe(true);
    expect(evaluate('tags == 0', { tags: [] })).toBe(false);
  });

  it('never takes an unanswered question for a zero or a false', () => {
    expect(evaluate('answer == 0', {})).toBe(false);
    expect(evaluate('answer == false', {})).toBe(false);
    expect(evaluate("answer == ''", { answer: 0 })).toBe(false);
    expect(evaluate('answer != null', { answer: false })).toBe(true);
  });

  it('reads a number where there is one, and falls back everywhere else', () => {
    expect([4, '4.5', ' 7 ', true, 0].map((value) => uiNumber(value, -1))).toEqual([
      4, 4.5, 7, 1, 0,
    ]);
    for (const value of [undefined, null, '', ' ', 'many', [], [5], {}, { toString: 1 }]) {
      expect(uiNumber(value, -1)).toBe(-1);
    }
    expect(uiNumber(Number.POSITIVE_INFINITY, -1)).toBe(-1);
  });

  it('reads members, indexes, and lengths', () => {
    const scope = { item: { price: 4, tags: ['a', 'b'] }, list: [10, 20] };
    expect(evaluate('item.price * list[1]', scope)).toBe(80);
    expect(evaluate('item.tags.length + "x".length', scope)).toBe(3);
    expect(evaluate("item['price']", scope)).toBe(4);
    expect(evaluate('list[5]', scope)).toBe(null);
  });

  it('never reaches the prototype chain', () => {
    expect(evaluate('item.constructor', { item: {} })).toBe(null);
    expect(evaluate("item['__proto__']", { item: {} })).toBe(null);
    expect(evaluate('toString', {})).toBe(null);
    expect(() => evaluate('constructor("x")', {})).toThrow(UiExpressionError);
  });

  it('runs only the listed functions', () => {
    expect(evaluate('round(2.345, 2)', {})).toBe(2.35);
    expect(evaluate('floor(2.7) + ceil(2.1) + abs(-1) + sqrt(9) + pow(2, 3)', {})).toBe(17);
    expect(evaluate('min(3, 1, 2) + max([4, 9])', {})).toBe(10);
    expect(evaluate('clamp(12, 0, 10)', {})).toBe(10);
    expect(evaluate('fixed(1.5)', {})).toBe('1.50');
    expect(evaluate('fixed("x")', {})).toBe('');
    expect(
      evaluate('len(items) + count(items, "done")', {
        items: [{ done: true }, { done: false }],
      }),
    ).toBe(3);
    expect(evaluate('sum(items, "p") + avg([2, 4])', { items: [{ p: 1 }, { p: 2 }] })).toBe(6);
    expect(evaluate('avg([])', {})).toBe(null);
    expect(evaluate('includes(tags, "a") && includes("abc", "b")', { tags: ['a'] })).toBe(true);
    expect(evaluate('join(range(3), "-")', {})).toBe('0-1-2');
    expect(evaluate('range(2, 5)', {})).toEqual([2, 3, 4]);
    expect(evaluate('len(range(0, 100000))', {})).toBe(uiListMax);
    expect(evaluate('upper("a") + lower("B") + str(1)', {})).toBe('Ab1');
    expect(evaluate('len(1)', {})).toBe(0);
    expect(() => evaluate('sum(3)', {})).toThrow(UiExpressionError);
    expect(() => evaluate('eval("1")', {})).toThrow(UiExpressionError);
  });

  it('formats numbers, money, and percents', () => {
    expect(evaluate('money(1234.5, "EUR")', {})).toMatch(/1.?234[.,]50/);
    expect(evaluate('money(5, "bad")', {})).toContain('5');
    expect(evaluate('money("x")', {})).toBe('');
    expect(evaluate('percent(0.25)', {})).toMatch(/25/);
    expect(evaluate('number(1234.567, 1)', {})).toMatch(/1.?234[.,]6/);
  });

  it('turns a division by zero into nothing', () => {
    expect(evaluate('1 / 0', {})).toBe(null);
  });

  it('refuses broken or oversized expressions', () => {
    expect(() => evaluate('1 +', {})).toThrow(UiExpressionError);
    expect(() => evaluate('"open', {})).toThrow(UiExpressionError);
    expect(() => evaluate('a b', {})).toThrow(UiExpressionError);
    expect(() => evaluate('a.1', {})).toThrow(UiExpressionError);
    expect(() => evaluate('#', {})).toThrow(UiExpressionError);
    expect(() => evaluate('(1', {})).toThrow(UiExpressionError);
    expect(() => evaluate(')', {})).toThrow(UiExpressionError);
    expect(() => evaluate('1'.repeat(501), {})).toThrow(UiExpressionError);
  });

  it('reads list literals and booleans', () => {
    expect(evaluate('[1, true, false, null][1]', {})).toBe(true);
    expect(evaluate('[]', {})).toEqual([]);
    expect(evaluate('+"2" + 1', {})).toBe(3);
  });
});

describe('text size', () => {
  it('refuses a short expression that would build a huge text', () => {
    const bomb = 'join(range(500), join(range(500), join(range(40), "xxxxxxxxxxxxxxxxxxxx")))';
    expect(() => evaluate(bomb, {})).toThrow('Text too long');
    expect(resolve(`{${bomb}}`, {})).toBe(null);
    expect(() => evaluate('s + s', { s: 'y'.repeat(uiTextMax) })).toThrow('Text too long');
    expect(display('z'.repeat(uiTextMax + 5))).toHaveLength(uiTextMax);
    expect(display(['a'.repeat(uiTextMax), 'b'])).toHaveLength(uiTextMax);
    expect(resolve(`${'w'.repeat(uiTextMax)}{1}`, {})).toHaveLength(uiTextMax);
  });
});

describe('display', () => {
  it('shows a value as plain text', () => {
    expect(display(0.1 + 0.2)).toBe('0.3');
    expect(display(3)).toBe('3');
    expect(display(null)).toBe('');
    expect(display(undefined)).toBe('');
    expect(display([1, 'a'])).toBe('1, a');
    expect(display({ a: 1 })).toBe('');
    expect(display(true)).toBe('true');
  });
});

describe('resolve', () => {
  it('fills in the expressions of a text', () => {
    expect(resolve('{seats} seats for {money(seats * 29, "USD")}', { seats: 2 })).toMatch(
      /^2 seats for .*58/,
    );
  });

  it('keeps the value of a whole expression', () => {
    expect(resolve('{range(2)}', {})).toEqual([0, 1]);
    expect(resolve(4, {})).toBe(4);
    expect(resolve(undefined, {})).toBe(null);
  });

  it('keeps doubled braces and quoted braces as text', () => {
    expect(resolve('{{literal}}', {})).toBe('{literal}');
    expect(resolve("{join(['a', 'b'], '}')}", {})).toBe('a}b');
    expect(resolve('{"a\\"}"}', {})).toBe('a"}');
  });

  it('blanks a failing expression and leaves an unclosed brace as text', () => {
    expect(resolve('x={nope(}!', {})).toBe('x=!');
    expect(resolve('{1 +}', {})).toBe(null);
    expect(resolve('open {brace', {})).toBe('open {brace');
  });
});
