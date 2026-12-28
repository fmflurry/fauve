import {
  display,
  evaluate,
  mailLinks,
  mailTarget,
  messageMaxLength,
  resolve,
  safeLinkUrl,
  sameUiValue,
  uiBindPattern,
  uiListMax,
  uiNumber,
  uiStateValue,
  type MailDevice,
  type UiNode,
  type UiScope,
  type UiValue,
} from '@fauve/shared';

export type UiOption = { readonly label: string; readonly value: UiValue };
export type UiColumn = { readonly label: string; readonly value: UiValue };
export type UiBar = { readonly label: string; readonly value: number; readonly share: number };

const drawnPassMax = 8;

export const uiTones = ['muted', 'accent', 'good', 'warn', 'bad', 'primary'] as const;

function isRecord(value: UiValue | undefined): value is Record<string, UiValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function prop(node: UiNode, name: string, scope: UiScope): UiValue {
  return resolve(node.props[name], scope);
}

export function text(node: UiNode, name: string, scope: UiScope): string {
  return display(prop(node, name, scope));
}

export function numberProp(node: UiNode, name: string, scope: UiScope, fallback: number): number {
  return uiNumber(prop(node, name, scope), fallback);
}

export function truthy(value: UiValue | undefined): boolean {
  return Array.isArray(value) ? value.length > 0 : Boolean(value);
}

export function shown(node: UiNode, scope: UiScope): boolean {
  const visible = node.props['visible'];
  if (visible === undefined) {
    return true;
  }
  if (typeof visible === 'string' && !visible.includes('{')) {
    try {
      return truthy(evaluate(visible, scope));
    } catch {
      return true;
    }
  }
  return truthy(prop(node, 'visible', scope));
}

export function tone(node: UiNode, scope: UiScope): string {
  const value = text(node, 'tone', scope);
  return (uiTones as readonly string[]).includes(value) ? `tone-${value}` : '';
}

function filled(value: UiValue, scope: UiScope, depth: number): UiValue {
  if (typeof value === 'string') {
    return resolve(value, scope);
  }
  if (depth === 0 || value === null || typeof value !== 'object') {
    return value;
  }
  return Array.isArray(value)
    ? value.map((item) => filled(item, scope, depth - 1))
    : Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, filled(item, scope, depth - 1)]),
      );
}

export function list(node: UiNode, name: string, scope: UiScope): UiValue[] {
  const raw = node.props[name];
  const value = Array.isArray(raw)
    ? raw.map((item) => filled(item, scope, 2))
    : prop(node, name, scope);
  return Array.isArray(value) ? value.slice(0, uiListMax) : [];
}

export function itemScope(scope: UiScope, item: UiValue, index: number): UiScope {
  return { ...scope, item, index };
}

function untouchedName(node: UiNode, state: UiScope): string | null {
  const name = node.props['bind'];
  const starts = node.type === 'toggle' || node.type === 'slider';
  return starts && typeof name === 'string' && sameUiValue(uiStateValue(state, name), null)
    ? name
    : null;
}

function untouchedControls(nodes: readonly UiNode[], state: UiScope): UiNode[] {
  return nodes.flatMap((node) => {
    const children = untouchedControls(node.children, state);
    return children.length > 0 || untouchedName(node, state) !== null
      ? [{ ...node, children }]
      : [];
  });
}

function startValues(
  nodes: readonly UiNode[],
  state: UiScope,
  scope: UiScope,
  values = new Map<string, UiValue>(),
): ReadonlyMap<string, UiValue> {
  for (const node of nodes.filter((each) => shown(each, scope))) {
    const name = untouchedName(node, state);
    if (name !== null && !values.has(name)) {
      values.set(name, node.type === 'slider' ? numberProp(node, 'min', scope, 0) : false);
    }
    const scopes =
      node.type === 'each'
        ? list(node, 'items', scope).map((item, index) => itemScope(scope, item, index))
        : [scope];
    for (const inner of scopes) {
      startValues(node.children, state, inner, values);
    }
  }
  return values;
}

export function drawnState(nodes: readonly UiNode[], state: UiScope): UiScope {
  const controls = untouchedControls(nodes, state);
  let values: ReadonlyMap<string, UiValue> = new Map();
  let settled = new Map<string, UiValue>();
  for (let pass = 0; pass < drawnPassMax; pass += 1) {
    const next = startValues(controls, state, { ...state, ...Object.fromEntries(values) });
    settled = new Map([...next].filter(([name, value]) => values.get(name) === value));
    const done = settled.size === next.size && settled.size === values.size;
    values = next;
    if (done) {
      break;
    }
  }
  return settled.size > 0 ? { ...state, ...Object.fromEntries(settled) } : state;
}

export function options(node: UiNode, scope: UiScope): UiOption[] {
  return list(node, 'options', scope).map((option) =>
    isRecord(option)
      ? {
          label: display(resolve(option['label'] ?? option['value'] ?? null, scope)),
          value: option['value'] ?? option['label'] ?? null,
        }
      : { label: display(option), value: option },
  );
}

export function pickedIndex(choices: readonly UiOption[], value: UiValue): number {
  return choices.findIndex((option) => sameUiValue(option.value, value));
}

export function columns(node: UiNode, scope: UiScope): UiColumn[] {
  const raw = node.props['columns'];
  const listed = Array.isArray(raw) ? raw.slice(0, uiListMax) : list(node, 'columns', scope);
  if (listed.length === 0) {
    const first = list(node, 'rows', scope)[0];
    if (isRecord(first) || Array.isArray(first)) {
      return Object.keys(first)
        .slice(0, uiListMax)
        .map((key) => ({
          label: Array.isArray(first) ? String(Number(key) + 1) : key,
          value: key,
        }));
    }
  }
  return listed.map((column) => {
    if (isRecord(column)) {
      const value = column['value'] ?? column['key'] ?? column['field'] ?? null;
      return { label: display(resolve(column['label'] ?? value, scope)), value };
    }
    return { label: display(column), value: column };
  });
}

export function cell(
  column: UiColumn,
  row: UiValue,
  index: number,
  columnIndex: number,
  scope: UiScope,
): string {
  const value = column.value;
  if (typeof value === 'string' && value.includes('{')) {
    return display(resolve(value, itemScope(scope, row, index)));
  }
  if (Array.isArray(row)) {
    return display(row[columnIndex] ?? null);
  }
  if (isRecord(row) && typeof value === 'string') {
    if (Object.hasOwn(row, value)) {
      return display(row[value]);
    }
    const match = /^item(?:\.([\w$]+)|\[(['"])([^'"]+)\2\])$/.exec(value.trim());
    const key = match?.[1] ?? match?.[3];
    if (key !== undefined && Object.hasOwn(row, key)) {
      return display(row[key]);
    }
  }
  return '';
}

export function bars(node: UiNode, scope: UiScope): UiBar[] {
  const points = list(node, 'data', scope).map((item, index) => {
    const inner = itemScope(scope, item, index);
    const label =
      node.props['label'] !== undefined
        ? display(resolve(node.props['label'], inner))
        : isRecord(item)
          ? display(item['label'] ?? null)
          : String(index + 1);
    const raw =
      node.props['value'] !== undefined
        ? resolve(node.props['value'], inner)
        : isRecord(item)
          ? (item['value'] ?? null)
          : item;
    const value = typeof raw === 'number' ? raw : Number(raw);
    return { label, value: Number.isFinite(value) ? value : 0 };
  });
  const top = Math.max(numberProp(node, 'max', scope, 0), ...points.map((point) => point.value), 0);
  return points.map((point) => ({
    ...point,
    share: top > 0 ? Math.max(0, Math.min(1, point.value / top)) : 0,
  }));
}

export function linePoints(points: readonly UiBar[]): string {
  if (points.length === 0) {
    return '';
  }
  const step = points.length === 1 ? 0 : 100 / (points.length - 1);
  return points
    .map((point, index) => `${(index * step).toFixed(2)},${(40 - point.share * 38 - 1).toFixed(2)}`)
    .join(' ');
}

export function chartSummary(points: readonly UiBar[], unit: string): string {
  return points.map((point) => `${point.label}: ${display(point.value)}${unit}`).join(', ');
}

export type UiEffect =
  | { readonly kind: 'set'; readonly values: Readonly<Record<string, UiValue>> }
  | { readonly kind: 'send'; readonly text: string }
  | { readonly kind: 'copy'; readonly text: string }
  | { readonly kind: 'open'; readonly url: string };

export function externalUrl(value: string): string | null {
  return safeLinkUrl(value);
}

export type UiMailLinks = { readonly primary: string; readonly appleMail: string | null };

export function mailLinksOf(
  value: UiValue | undefined,
  scope: UiScope,
  device: MailDevice,
): UiMailLinks | null {
  const given = resolve(value, scope);
  const target = mailTarget(
    isRecord(given)
      ? {
          messageId: resolve(given['messageId'], scope),
          webLink: resolve(given['webLink'], scope),
        }
      : null,
  );
  const links = target === null ? null : mailLinks(target, device);
  return links === null || links.primary === null
    ? null
    : { primary: links.primary, appleMail: links.appleMail };
}

export function effects(
  action: UiValue | undefined,
  scope: UiScope,
  device: MailDevice = 'other',
): UiEffect[] {
  const steps = Array.isArray(action) ? action : [action ?? null];
  const set: Record<string, UiValue> = {};
  const after: UiEffect[] = [];
  for (const step of steps) {
    if (!isRecord(step)) {
      continue;
    }
    const changes = step['set'];
    if (isRecord(changes)) {
      for (const [name, value] of Object.entries(changes)) {
        if (uiBindPattern.test(name)) {
          set[name] = resolve(value, { ...scope, ...set });
        }
      }
    }
    const next = { ...scope, ...set };
    const send = display(resolve(step['send'] ?? null, next)).trim();
    if (send.length > 0 && send.length <= messageMaxLength) {
      after.push({ kind: 'send', text: send });
    }
    const copy = display(resolve(step['copy'] ?? null, next));
    if (copy.length > 0) {
      after.push({ kind: 'copy', text: copy });
    }
    const open = externalUrl(display(resolve(step['open'] ?? null, next)));
    if (open !== null) {
      after.push({ kind: 'open', url: open });
    }
    const mail = mailLinksOf(step['open-mail'], next, device)?.primary ?? null;
    if (mail !== null) {
      after.push({ kind: 'open', url: mail });
    }
  }
  return Object.keys(set).length > 0 ? [{ kind: 'set', values: set }, ...after] : after;
}

export function toggled(current: UiValue | undefined, value: UiValue): UiValue[] {
  const values = Array.isArray(current) ? current : [];
  return values.includes(value) ? values.filter((each) => each !== value) : [...values, value];
}
