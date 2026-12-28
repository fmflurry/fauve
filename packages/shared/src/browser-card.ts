import './browser-validation.js';
import type { UiValue } from './ui-expression.js';
import { isUiSecretKind, isUiSecretName, type UiNode, type UiSecretKind } from './ui-spec.js';
import { secretHosts } from './secrets.js';

export type BrowserCardSecret = {
  readonly name: string;
  readonly kind: UiSecretKind;
  readonly label: string;
};

export const browserCardSecretsMax = 6;
const labelMaxLength = 60;

export function browserCardSecrets(value: UiValue | undefined): BrowserCardSecret[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > browserCardSecretsMax) {
    return null;
  }
  const secrets: BrowserCardSecret[] = [];
  for (const entry of value) {
    const record =
      typeof entry === 'string'
        ? { name: entry }
        : typeof entry === 'object' && entry !== null && !Array.isArray(entry)
          ? entry
          : null;
    const name = record?.['name'];
    const kind = record?.['kind'] ?? 'password';
    const label = record?.['label'] ?? name;
    if (!isUiSecretName(name) || !isUiSecretKind(kind) || typeof label !== 'string') {
      return null;
    }
    if (!secrets.some((secret) => secret.name === name)) {
      secrets.push({ name, kind, label: label.trim().slice(0, labelMaxLength) || name });
    }
  }
  return secrets;
}

export type BrowserCardView = {
  readonly url: string;
  readonly secrets: readonly BrowserCardSecret[];
  readonly hosts: readonly string[] | null;
};

export function browserCardView(node: UiNode): BrowserCardView {
  const url = typeof node.props['url'] === 'string' ? node.props['url'] : '';
  const raw = node.props['secrets'];
  const secrets = raw === undefined ? null : browserCardSecrets(raw);
  const hosts = node.props['host'] === undefined ? undefined : secretHosts(node.props['host']);
  if (node.type !== 'browser' || secrets === null || hosts === null) {
    return { url, secrets: [], hosts: null };
  }
  return { url, secrets, hosts: hosts ?? null };
}

export const browserCardNoThumbnail = ['no_page', 'secret_site', 'unavailable'] as const;
export type BrowserCardNoThumbnail = (typeof browserCardNoThumbnail)[number];

export type BrowserCard = {
  readonly open: boolean;
  readonly url: string | null;
  readonly title: string | null;
  readonly thumbnail: string | null;
  readonly noThumbnail: BrowserCardNoThumbnail | null;
};

export const browserCardThumbnailPrefix = 'data:image/jpeg;base64,';

const textOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

export function readBrowserCard(value: unknown): BrowserCard | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const card: unknown = Reflect.get(value, 'card');
  if (typeof card !== 'object' || card === null) {
    return null;
  }
  const open: unknown = Reflect.get(card, 'open');
  const url: unknown = Reflect.get(card, 'url');
  const title: unknown = Reflect.get(card, 'title');
  const thumbnail: unknown = Reflect.get(card, 'thumbnail');
  const noThumbnail: unknown = Reflect.get(card, 'noThumbnail');
  if (
    typeof open !== 'boolean' ||
    !textOrNull(url) ||
    !textOrNull(title) ||
    !textOrNull(thumbnail) ||
    (thumbnail !== null && !thumbnail.startsWith(browserCardThumbnailPrefix)) ||
    !(noThumbnail === null || (browserCardNoThumbnail as readonly unknown[]).includes(noThumbnail))
  ) {
    return null;
  }
  return {
    open,
    url,
    title,
    thumbnail,
    noThumbnail: noThumbnail as BrowserCardNoThumbnail | null,
  };
}

export type BrowserCardAction =
  | { readonly kind: 'open'; readonly url: string }
  | { readonly kind: 'read' }
  | { readonly kind: 'type'; readonly field: string; readonly text: string }
  | { readonly kind: 'click'; readonly target: string }
  | { readonly kind: 'secret'; readonly field: string; readonly name: string };

export const browserCardFieldMax = 200;
export const browserCardTextMax = 2_000;
const urlMax = 2_048;

function quoted(value: string, max: number): string {
  return JSON.stringify(value.replace(/\s+/g, ' ').trim().slice(0, max));
}

function fieldPart(field: string): string {
  return field.trim().length > 0
    ? `the field ${quoted(field, browserCardFieldMax)}`
    : 'the field that fits on the page';
}

export function browserCardMessage(action: BrowserCardAction): string {
  switch (action.kind) {
    case 'open':
      return `Open ${quoted(action.url, urlMax)} in your browser with browser_open, then tell me in a line or two what the page shows.`;
    case 'read':
      return 'Read the page open in your browser with browser_read, then tell me in a line or two what it shows.';
    case 'type':
      return `In your browser, type ${quoted(action.text, browserCardTextMax)} in ${fieldPart(action.field)} with browser_type.`;
    case 'click':
      return `In your browser, click ${quoted(action.target, browserCardFieldMax)} with browser_click.`;
    case 'secret':
      return `In your browser, fill ${fieldPart(action.field)} with {{secrets.${action.name}}}: run browser_type with the text {{secrets.${action.name}}} as is.`;
    default: {
      const unknown: never = action;
      return unknown;
    }
  }
}
