export type UiValue = string | number | boolean | null | UiValue[] | { [key: string]: UiValue };
export type UiScope = Readonly<Record<string, UiValue | undefined>>;

export class UiExpressionError extends Error {}

export const uiExpressionMaxLength = 500;
export const uiListMax = 500;
export const uiTextMax = 10_000;

function capped(text: string): string {
  if (text.length > uiTextMax) {
    throw new UiExpressionError('Text too long');
  }
  return text;
}

type Token =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'name'; readonly value: string }
  | { readonly kind: 'op'; readonly value: string };

type Node =
  | { readonly kind: 'literal'; readonly value: UiValue }
  | { readonly kind: 'name'; readonly name: string }
  | { readonly kind: 'list'; readonly items: readonly Node[] }
  | { readonly kind: 'member'; readonly target: Node; readonly key: Node }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly Node[] }
  | { readonly kind: 'unary'; readonly op: string; readonly operand: Node }
  | { readonly kind: 'binary'; readonly op: string; readonly left: Node; readonly right: Node }
  | { readonly kind: 'ternary'; readonly test: Node; readonly yes: Node; readonly no: Node };

const operators = [
  '===',
  '!==',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '<',
  '>',
  '+',
  '-',
  '*',
  '/',
  '%',
  '!',
  '?',
  ':',
  '(',
  ')',
  '[',
  ']',
  ',',
  '.',
];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const char = source[at] ?? '';
    if (/\s/.test(char)) {
      at += 1;
      continue;
    }
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/i.exec(source.slice(at));
    if (number !== null) {
      tokens.push({ kind: 'number', value: Number(number[0]) });
      at += number[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(at));
    if (name !== null) {
      tokens.push({ kind: 'name', value: name[0] });
      at += name[0].length;
      continue;
    }
    if (char === '"' || char === "'") {
      let value = '';
      let end = at + 1;
      while (end < source.length && source[end] !== char) {
        if (source[end] === '\\' && end + 1 < source.length) {
          end += 1;
        }
        value += source[end];
        end += 1;
      }
      if (end >= source.length) {
        throw new UiExpressionError('Unterminated string');
      }
      tokens.push({ kind: 'string', value });
      at = end + 1;
      continue;
    }
    const op = operators.find((candidate) => source.startsWith(candidate, at));
    if (op === undefined) {
      throw new UiExpressionError(`Unexpected ${char}`);
    }
    tokens.push({ kind: 'op', value: op });
    at += op.length;
  }
  return tokens;
}

const binaryLevels: readonly (readonly string[])[] = [
  ['||'],
  ['&&'],
  ['==', '!=', '===', '!=='],
  ['<', '<=', '>', '>='],
  ['+', '-'],
  ['*', '/', '%'],
];

class Parser {
  private at = 0;
  constructor(private readonly tokens: readonly Token[]) {}

  parse(): Node {
    const node = this.ternary();
    if (this.at < this.tokens.length) {
      throw new UiExpressionError('Unexpected token');
    }
    return node;
  }

  private peekOp(...ops: string[]): string | null {
    const token = this.tokens[this.at];
    return token?.kind === 'op' && ops.includes(token.value) ? token.value : null;
  }

  private expect(op: string): void {
    if (this.peekOp(op) === null) {
      throw new UiExpressionError(`Expected ${op}`);
    }
    this.at += 1;
  }

  private ternary(): Node {
    const test = this.binary(0);
    if (this.peekOp('?') === null) {
      return test;
    }
    this.at += 1;
    const yes = this.ternary();
    this.expect(':');
    const no = this.ternary();
    return { kind: 'ternary', test, yes, no };
  }

  private binary(level: number): Node {
    const ops = binaryLevels[level];
    if (ops === undefined) {
      return this.unary();
    }
    let left = this.binary(level + 1);
    for (let op = this.peekOp(...ops); op !== null; op = this.peekOp(...ops)) {
      this.at += 1;
      left = { kind: 'binary', op, left, right: this.binary(level + 1) };
    }
    return left;
  }

  private unary(): Node {
    const op = this.peekOp('!', '-', '+');
    if (op !== null) {
      this.at += 1;
      return { kind: 'unary', op, operand: this.unary() };
    }
    return this.postfix(this.primary());
  }

  private postfix(node: Node): Node {
    let current = node;
    for (;;) {
      if (this.peekOp('.') !== null) {
        this.at += 1;
        const name = this.tokens[this.at];
        if (name?.kind !== 'name') {
          throw new UiExpressionError('Expected a name after .');
        }
        this.at += 1;
        current = { kind: 'member', target: current, key: { kind: 'literal', value: name.value } };
      } else if (this.peekOp('[') !== null) {
        this.at += 1;
        const key = this.ternary();
        this.expect(']');
        current = { kind: 'member', target: current, key };
      } else {
        return current;
      }
    }
  }

  private primary(): Node {
    const token = this.tokens[this.at];
    if (token === undefined) {
      throw new UiExpressionError('Unexpected end');
    }
    this.at += 1;
    if (token.kind === 'number' || token.kind === 'string') {
      return { kind: 'literal', value: token.value };
    }
    if (token.kind === 'name') {
      if (token.value === 'true' || token.value === 'false') {
        return { kind: 'literal', value: token.value === 'true' };
      }
      if (token.value === 'null') {
        return { kind: 'literal', value: null };
      }
      if (this.peekOp('(') !== null) {
        this.at += 1;
        return { kind: 'call', name: token.value, args: this.items(')') };
      }
      return { kind: 'name', name: token.value };
    }
    if (token.value === '(') {
      const inner = this.ternary();
      this.expect(')');
      return inner;
    }
    if (token.value === '[') {
      return { kind: 'list', items: this.items(']') };
    }
    throw new UiExpressionError(`Unexpected ${token.value}`);
  }

  private items(close: string): Node[] {
    const items: Node[] = [];
    if (this.peekOp(close) !== null) {
      this.at += 1;
      return items;
    }
    for (;;) {
      items.push(this.ternary());
      if (this.peekOp(',') !== null) {
        this.at += 1;
        continue;
      }
      this.expect(close);
      return items;
    }
  }
}

const parsed = new Map<string, Node>();
const parsedMax = 2000;

function parse(source: string): Node {
  const known = parsed.get(source);
  if (known !== undefined) {
    return known;
  }
  if (source.length > uiExpressionMaxLength) {
    throw new UiExpressionError('Expression too long');
  }
  const node = new Parser(tokenize(source)).parse();
  if (parsed.size >= parsedMax) {
    parsed.clear();
  }
  parsed.set(source, node);
  return node;
}

const blockedKeys = new Set(['__proto__', 'prototype', 'constructor']);

function isRecord(value: unknown): value is Record<string, UiValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNumber(value: UiValue | undefined): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return Number(value);
  }
  return Number.NaN;
}

function finite(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

function truthy(value: UiValue | undefined): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return Boolean(value);
}

function member(target: UiValue | undefined, key: UiValue): UiValue {
  if (key === 'length' && (typeof target === 'string' || Array.isArray(target))) {
    return target.length;
  }
  if (Array.isArray(target) && typeof key === 'number') {
    return target[key] ?? null;
  }
  if (isRecord(target) && typeof key === 'string' && !blockedKeys.has(key)) {
    return Object.hasOwn(target, key) ? (target[key] ?? null) : null;
  }
  return null;
}

function list(value: UiValue | undefined): UiValue[] {
  if (!Array.isArray(value)) {
    throw new UiExpressionError('Expected a list');
  }
  return value;
}

function field(item: UiValue, key: UiValue | undefined): UiValue {
  return key === undefined || key === null ? item : member(item, key);
}

function decimals(value: UiValue | undefined, fallback: number): number {
  const count = value === undefined ? fallback : toNumber(value);
  return Number.isInteger(count) && count >= 0 && count <= 10 ? count : fallback;
}

function money(amount: UiValue | undefined, currency: UiValue | undefined): string {
  const code = typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : 'USD';
  const value = toNumber(amount);
  if (!Number.isFinite(value)) {
    return '';
  }
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(value);
}

type Fn = (args: (UiValue | undefined)[]) => UiValue;

const functions: Readonly<Record<string, Fn>> = {
  round: ([value, digits]) => {
    const factor = 10 ** decimals(digits, 0);
    return finite(Math.round(toNumber(value) * factor) / factor);
  },
  floor: ([value]) => finite(Math.floor(toNumber(value))),
  ceil: ([value]) => finite(Math.ceil(toNumber(value))),
  abs: ([value]) => finite(Math.abs(toNumber(value))),
  sqrt: ([value]) => finite(Math.sqrt(toNumber(value))),
  pow: ([base, exponent]) => finite(toNumber(base) ** toNumber(exponent)),
  min: (args) => finite(Math.min(...(Array.isArray(args[0]) ? args[0] : args).map(toNumber))),
  max: (args) => finite(Math.max(...(Array.isArray(args[0]) ? args[0] : args).map(toNumber))),
  clamp: ([value, low, high]) =>
    finite(Math.min(Math.max(toNumber(value), toNumber(low)), toNumber(high))),
  fixed: ([value, digits]) => {
    const number = toNumber(value);
    return Number.isFinite(number) ? number.toFixed(decimals(digits, 2)) : '';
  },
  number: ([value, digits]) => {
    const number = toNumber(value);
    return Number.isFinite(number)
      ? new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals(digits, 2) }).format(
          number,
        )
      : '';
  },
  money: ([value, currency]) => money(value, currency),
  percent: ([value, digits]) => {
    const number = toNumber(value);
    return Number.isFinite(number)
      ? new Intl.NumberFormat(undefined, {
          style: 'percent',
          maximumFractionDigits: decimals(digits, 0),
        }).format(number)
      : '';
  },
  len: ([value]) => (typeof value === 'string' || Array.isArray(value) ? value.length : 0),
  sum: ([items, key]) =>
    finite(
      list(items).reduce<number>((total, item) => total + (toNumber(field(item, key)) || 0), 0),
    ),
  avg: ([items, key]) => {
    const values = list(items);
    return values.length === 0
      ? null
      : finite(
          values.reduce<number>((total, item) => total + (toNumber(field(item, key)) || 0), 0) /
            values.length,
        );
  },
  count: ([items, key]) => list(items).filter((item) => truthy(field(item, key))).length,
  includes: ([items, value]) =>
    typeof items === 'string'
      ? typeof value === 'string' && items.includes(value)
      : list(items).some((item) => item === value),
  join: ([items, separator]) => {
    const parts = list(items).map((item) => display(item));
    const glue = typeof separator === 'string' ? separator : ', ';
    const size =
      parts.reduce((total, part) => total + part.length, 0) +
      glue.length * Math.max(0, parts.length - 1);
    if (size > uiTextMax) {
      throw new UiExpressionError('Text too long');
    }
    return parts.join(glue);
  },
  range: ([from, to]) => {
    const start = to === undefined ? 0 : Math.trunc(toNumber(from));
    const end = Math.trunc(toNumber(to === undefined ? from : to));
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return [];
    }
    const length = Math.max(0, Math.min(end - start, uiListMax));
    return Array.from({ length }, (_, index) => start + index);
  },
  upper: ([value]) => display(value).toUpperCase(),
  lower: ([value]) => display(value).toLowerCase(),
  str: ([value]) => display(value),
};

function orNothing(value: UiValue | undefined): UiValue {
  const empty = value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
  return empty ? null : value;
}

export function sameUiValue(left: UiValue | undefined, right: UiValue | undefined): boolean {
  return orNothing(left) === orNothing(right);
}

export function uiStateValue(state: UiScope, name: string): UiValue {
  return Object.hasOwn(state, name) ? (state[name] ?? null) : null;
}

export function uiNumber(value: UiValue | undefined, fallback: number): number {
  const number = toNumber(value);
  return Number.isFinite(number) ? number : fallback;
}

function compare(op: string, left: UiValue | undefined, right: UiValue | undefined): boolean {
  if (op === '==' || op === '===') {
    return sameUiValue(left, right);
  }
  if (op === '!=' || op === '!==') {
    return !sameUiValue(left, right);
  }
  const both =
    typeof left === 'string' && typeof right === 'string'
      ? [left, right]
      : [toNumber(left), toNumber(right)];
  const [a, b] = both as [number | string, number | string];
  switch (op) {
    case '<':
      return a < b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    default:
      return a >= b;
  }
}

function arithmetic(op: string, left: UiValue | undefined, right: UiValue | undefined): UiValue {
  if (op === '+' && (typeof left === 'string' || typeof right === 'string')) {
    return capped(display(left) + display(right));
  }
  const a = toNumber(left);
  const b = toNumber(right);
  switch (op) {
    case '+':
      return finite(a + b);
    case '-':
      return finite(a - b);
    case '*':
      return finite(a * b);
    case '/':
      return finite(a / b);
    default:
      return finite(a % b);
  }
}

function run(node: Node, scope: UiScope): UiValue {
  switch (node.kind) {
    case 'literal':
      return node.value;
    case 'name':
      return uiStateValue(scope, node.name);
    case 'list':
      if (node.items.length > uiListMax) {
        throw new UiExpressionError('List too long');
      }
      return node.items.map((item) => run(item, scope));
    case 'member':
      return member(run(node.target, scope), run(node.key, scope));
    case 'call': {
      const fn = Object.hasOwn(functions, node.name) ? functions[node.name] : undefined;
      if (fn === undefined) {
        throw new UiExpressionError(`Unknown function ${node.name}`);
      }
      return fn(node.args.map((arg) => run(arg, scope)));
    }
    case 'unary': {
      const value = run(node.operand, scope);
      if (node.op === '!') {
        return !truthy(value);
      }
      return finite(node.op === '-' ? -toNumber(value) : toNumber(value));
    }
    case 'ternary':
      return truthy(run(node.test, scope)) ? run(node.yes, scope) : run(node.no, scope);
    case 'binary': {
      if (node.op === '&&') {
        const left = run(node.left, scope);
        return truthy(left) ? run(node.right, scope) : left;
      }
      if (node.op === '||') {
        const left = run(node.left, scope);
        return truthy(left) ? left : run(node.right, scope);
      }
      const left = run(node.left, scope);
      const right = run(node.right, scope);
      return ['+', '-', '*', '/', '%'].includes(node.op)
        ? arithmetic(node.op, left, right)
        : compare(node.op, left, right);
    }
  }
}

export function evaluate(source: string, scope: UiScope): UiValue {
  return run(parse(source), scope);
}

export function display(value: UiValue | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(10)));
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => display(item))
      .join(', ')
      .slice(0, uiTextMax);
  }
  if (typeof value === 'object') {
    return '';
  }
  return String(value).slice(0, uiTextMax);
}

function pieces(text: string): ({ text: string } | { expression: string })[] {
  const parts: ({ text: string } | { expression: string })[] = [];
  let plain = '';
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    if ((char === '{' || char === '}') && text[at + 1] === char) {
      plain += char;
      at += 2;
      continue;
    }
    if (char !== '{') {
      plain += char;
      at += 1;
      continue;
    }
    let end = at + 1;
    let quote: string | null = null;
    while (end < text.length && (quote !== null || text[end] !== '}')) {
      const inner = text[end];
      if (quote !== null && inner === '\\') {
        end += 1;
      } else if (inner === quote) {
        quote = null;
      } else if (quote === null && (inner === '"' || inner === "'")) {
        quote = inner;
      }
      end += 1;
    }
    if (end >= text.length) {
      plain += text.slice(at);
      break;
    }
    if (plain.length > 0) {
      parts.push({ text: plain });
      plain = '';
    }
    parts.push({ expression: text.slice(at + 1, end) });
    at = end + 1;
  }
  if (plain.length > 0) {
    parts.push({ text: plain });
  }
  return parts;
}

export function resolve(value: UiValue | undefined, scope: UiScope): UiValue {
  if (typeof value !== 'string') {
    return value ?? null;
  }
  const parts = pieces(value);
  const safe = (expression: string): UiValue => {
    try {
      return evaluate(expression, scope);
    } catch {
      return null;
    }
  };
  const only = parts.length === 1 ? parts[0] : undefined;
  if (only !== undefined && 'expression' in only) {
    return safe(only.expression);
  }
  return parts
    .map((part) => ('expression' in part ? display(safe(part.expression)) : part.text))
    .join('')
    .slice(0, uiTextMax);
}
