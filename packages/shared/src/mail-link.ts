import type { UiValue } from './ui-expression.js';

const mailUrlMaxLength = 2000;
const atom = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const domain = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const mailtoFields = new Set(['to', 'cc', 'bcc', 'subject', 'body', 'in-reply-to']);
const addressFields = new Set(['to', 'cc', 'bcc']);
const addressesMax = 20;

function decoded(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function hasScheme(value: string, scheme: string): boolean {
  return value.slice(0, scheme.length).toLowerCase() === scheme;
}

function address(value: string): string | null {
  const trimmed = value.trim();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || trimmed.length > 254) {
    return null;
  }
  const local = trimmed.slice(0, at);
  const host = trimmed.slice(at + 1);
  return atom.test(local) && domain.test(host)
    ? `${encodeURIComponent(local)}@${host.toLowerCase()}`
    : null;
}

function addresses(value: string): string[] | null {
  const list = value
    .split(',')
    .map((each) => each.trim())
    .filter((each) => each.length > 0);
  if (list.length > addressesMax) {
    return null;
  }
  const checked = list.map(address);
  return checked.every((each): each is string => each !== null) ? checked : null;
}

export function mailtoUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!hasScheme(trimmed, 'mailto:') || trimmed.length > mailUrlMaxLength) {
    return null;
  }
  const rest = trimmed.slice('mailto:'.length);
  const question = rest.indexOf('?');
  const head = decoded(question === -1 ? rest : rest.slice(0, question));
  const to = head === null ? null : addresses(head);
  if (to === null || rest.includes('#')) {
    return null;
  }
  const fields: string[] = [];
  if (question !== -1) {
    for (const pair of rest.slice(question + 1).split('&')) {
      if (pair.length === 0) {
        continue;
      }
      const equals = pair.indexOf('=');
      const name = (equals === -1 ? pair : pair.slice(0, equals)).toLowerCase();
      const field = decoded(equals === -1 ? '' : pair.slice(equals + 1));
      if (!mailtoFields.has(name) || field === null) {
        return null;
      }
      if (addressFields.has(name)) {
        const list = addresses(field);
        if (list === null) {
          return null;
        }
        fields.push(`${name}=${list.join(',')}`);
      } else if (name === 'in-reply-to') {
        const id = messageId(field);
        if (id === null) {
          return null;
        }
        fields.push(`${name}=${encodeURIComponent(`<${id}>`)}`);
      } else {
        fields.push(`${name}=${encodeURIComponent(field)}`);
      }
    }
  }
  if (to.length === 0 && fields.length === 0) {
    return null;
  }
  return `mailto:${to.join(',')}${fields.length > 0 ? `?${fields.join('&')}` : ''}`;
}

export function messageId(value: string): string | null {
  let id = value.trim();
  if (id.startsWith('<') && id.endsWith('>')) {
    id = id.slice(1, -1);
  }
  const at = id.lastIndexOf('@');
  if (at <= 0 || at === id.length - 1 || id.length > 250) {
    return null;
  }
  const left = id.slice(0, at);
  const right = id.slice(at + 1);
  return atom.test(left) && atom.test(right) && !right.includes('@') ? id : null;
}

export function messageUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!hasScheme(trimmed, 'message:')) {
    return null;
  }
  const rest = trimmed.slice('message:'.length).replace(/^\/\//, '');
  const raw = decoded(rest);
  const id = raw === null ? null : messageId(raw);
  if (id === null) {
    return null;
  }
  const at = id.lastIndexOf('@');
  return `message:%3C${encodeURIComponent(id.slice(0, at))}@${encodeURIComponent(id.slice(at + 1))}%3E`;
}

const outlookRoute = /^[A-Za-z0-9._~/-]{0,200}$/;
const outlookField = /^[A-Za-z][A-Za-z0-9_-]{0,40}$/;

export function outlookUrl(value: string): string | null {
  const trimmed = value.trim();
  if (
    !hasScheme(trimmed, 'ms-outlook://') ||
    trimmed.length > mailUrlMaxLength ||
    trimmed.includes('#')
  ) {
    return null;
  }
  const rest = trimmed.slice('ms-outlook://'.length);
  const question = rest.indexOf('?');
  const route = question === -1 ? rest : rest.slice(0, question);
  if (!outlookRoute.test(route) || route.split('/').some((part) => part === '..')) {
    return null;
  }
  const fields: string[] = [];
  if (question !== -1) {
    for (const pair of rest.slice(question + 1).split('&')) {
      if (pair.length === 0) {
        continue;
      }
      const equals = pair.indexOf('=');
      const name = equals === -1 ? pair : pair.slice(0, equals);
      const field = decoded(equals === -1 ? '' : pair.slice(equals + 1));
      if (!outlookField.test(name) || field === null) {
        return null;
      }
      fields.push(`${name}=${encodeURIComponent(field)}`);
    }
  }
  return `ms-outlook://${route}${fields.length > 0 ? `?${fields.join('&')}` : ''}`;
}

export function mailUrl(value: string): string | null {
  return mailtoUrl(value) ?? messageUrl(value) ?? outlookUrl(value);
}

export type MailTarget = {
  readonly messageId: string | null;
  readonly webLink: string | null;
};

export type MailDevice = 'apple' | 'other';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export function mailTarget(value: UiValue | undefined): MailTarget | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawId = value['messageId'];
  const id = typeof rawId === 'string' ? messageId(rawId) : null;
  const webLink = httpsUrl(value['webLink']);
  return id === null && webLink === null ? null : { messageId: id, webLink };
}

export type MailLinks = {
  readonly primary: string | null;
  readonly appleMail: string | null;
};

export function mailLinks(target: MailTarget, device: MailDevice): MailLinks {
  const apple =
    device === 'apple' && target.messageId !== null
      ? messageUrl(`message:${target.messageId}`)
      : null;
  if (target.webLink !== null) {
    return { primary: target.webLink, appleMail: apple };
  }
  return { primary: apple, appleMail: null };
}
