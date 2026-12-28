import type { UiValue } from './ui-expression.js';
import { literalMapMarkers, uiMapData, type UiMapData } from './ui-map.js';
import { hookSecretPrefix, secretComputer, secretHosts } from './secrets.js';
import { mailUrl } from './mail-link.js';

export const uiComponentTypes = [
  'row',
  'column',
  'grid',
  'box',
  'each',
  'title',
  'text',
  'stat',
  'badge',
  'divider',
  'slider',
  'number',
  'input',
  'toggle',
  'select',
  'choice',
  'button',
  'table',
  'chart',
  'map',
  'progress',
  'list',
  'image',
  'youtube',
  'link',
  'browser',
  'mail',
] as const;

export type UiComponentType = (typeof uiComponentTypes)[number];

const commonProps = ['visible'];

const catalog: Readonly<
  Record<UiComponentType, { readonly props: readonly string[]; readonly children?: true }>
> = {
  row: { props: ['gap', 'align', 'wrap'], children: true },
  column: { props: ['gap', 'align'], children: true },
  grid: { props: ['columns', 'gap'], children: true },
  box: { props: ['title', 'subtitle', 'tone'], children: true },
  each: { props: ['items'], children: true },
  title: { props: ['text', 'size'] },
  text: { props: ['text', 'tone', 'size'] },
  stat: { props: ['label', 'value', 'hint', 'tone'] },
  badge: { props: ['text', 'tone'] },
  divider: { props: [] },
  slider: { props: ['bind', 'label', 'min', 'max', 'step', 'unit'] },
  number: { props: ['bind', 'label', 'min', 'max', 'step'] },
  input: {
    props: ['bind', 'label', 'placeholder', 'multiline', 'secret', 'host', 'computer', 'kind'],
  },
  toggle: { props: ['bind', 'label'] },
  select: { props: ['bind', 'label', 'options'] },
  choice: { props: ['bind', 'label', 'options', 'multiple'] },
  button: { props: ['label', 'action', 'tone', 'disabled'] },
  table: { props: ['columns', 'rows'] },
  chart: { props: ['kind', 'data', 'label', 'value', 'unit', 'max'] },
  map: { props: ['markers', 'legend', 'center', 'zoom'] },
  progress: { props: ['value', 'max', 'label'] },
  list: { props: ['items', 'item', 'ordered'] },
  image: { props: ['attachment', 'alt'] },
  youtube: { props: ['video', 'title'] },
  link: { props: ['label', 'url', 'mail'] },
  browser: { props: ['url', 'secrets', 'host'] },
  mail: { props: ['label', 'messageId', 'subject', 'from', 'webUrl'] },
};

export type UiNode = {
  readonly type: UiComponentType;
  readonly props: Readonly<Record<string, UiValue>>;
  readonly children: readonly UiNode[];
};

export type UiState = Readonly<Record<string, UiValue>>;

export type UiSpec = {
  readonly title: string | null;
  readonly state: UiState;
  readonly nodes: readonly UiNode[];
};

export const uiSourceMaxLength = 60_000;
export const uiNodeMax = 300;
export const uiDepthMax = 12;
const stateKeyMax = 100;
const titleMaxLength = 120;
export const uiBindPattern = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const reservedNames = new Set(['item', 'index', 'true', 'false', 'null', '__proto__']);
export const uiSecretPattern = /^(?=.{1,64}$)[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

export function isUiSecretName(value: unknown): value is string {
  return (
    typeof value === 'string' && uiSecretPattern.test(value) && !value.startsWith(hookSecretPrefix)
  );
}

export const uiSecretKinds = ['password', 'email', 'text'] as const;
export type UiSecretKind = (typeof uiSecretKinds)[number];

export function isUiSecretKind(value: unknown): value is UiSecretKind {
  return typeof value === 'string' && (uiSecretKinds as readonly string[]).includes(value);
}

export function uiSecretKind(node: UiNode): UiSecretKind {
  const kind = node.props['kind'];
  return isUiSecretKind(kind) ? kind : 'password';
}

export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value.trim());
}

export function uiSecretRef(name: string): string {
  return `{{secrets.${name}}}`;
}

function isRecord(value: unknown): value is Record<string, UiValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isComponentType(value: unknown): value is UiComponentType {
  return typeof value === 'string' && (uiComponentTypes as readonly string[]).includes(value);
}

function componentType(value: unknown): UiComponentType | null {
  const type = value === 'card' ? 'box' : value;
  return isComponentType(type) ? type : null;
}

export function parseUiSpec(source: string): UiSpec | null {
  if (source.length > uiSourceMaxLength) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return null;
  }
  const root = Array.isArray(raw) ? { ui: raw } : raw;
  if (!isRecord(root)) {
    return null;
  }
  const ui = root['ui'];
  const top =
    componentType(root['type']) !== null
      ? [root]
      : Array.isArray(ui)
        ? ui
        : isRecord(ui)
          ? [ui]
          : null;
  if (top === null) {
    return null;
  }
  let budget = uiNodeMax;
  const read = (value: UiValue, depth: number): UiNode | null => {
    const type = isRecord(value) ? componentType(value['type']) : null;
    if (!isRecord(value) || type === null || depth > uiDepthMax || budget <= 0) {
      return null;
    }
    budget -= 1;
    const allowed = [...catalog[type].props, ...commonProps];
    const props: Record<string, UiValue> = {};
    for (const key of allowed) {
      const prop = value[key];
      if (prop !== undefined && Object.hasOwn(value, key)) {
        props[key] = prop;
      }
    }
    if (type === 'text' && props['text'] === undefined && typeof value['value'] === 'string') {
      props['text'] = value['value'];
    }
    if (typeof props['bind'] === 'string' && !uiBindPattern.test(props['bind'])) {
      delete props['bind'];
    }
    if (props['secret'] !== undefined) {
      if (type !== 'input' || !isUiSecretName(props['secret'])) {
        return null;
      }
      delete props['multiline'];
      if (props['kind'] !== undefined && !isUiSecretKind(props['kind'])) {
        return null;
      }
      if (props['host'] !== undefined) {
        const hosts = secretHosts(props['host']);
        if (hosts === null) {
          return null;
        }
        props['host'] = hosts;
      }
      if (props['computer'] !== undefined) {
        const computer = secretComputer(props['computer']);
        if (computer === null || props['host'] !== undefined) {
          return null;
        }
        props['computer'] = computer;
      }
    } else if (type !== 'browser') {
      delete props['host'];
      delete props['computer'];
      if (type === 'input') {
        if (props['kind'] === 'password') {
          return null;
        }
        delete props['kind'];
      }
    }
    if (type === 'mail') {
      const mail = uiMailView(props);
      if (mail === null) {
        return null;
      }
      for (const key of Object.keys(props)) {
        delete props[key];
      }
      Object.assign(props, mailProps(mail));
    }
    if (type === 'map' && props['markers'] !== undefined) {
      props['markers'] = literalMapMarkers(props['markers']);
    }
    const kids = catalog[type].children === true ? value['children'] : undefined;
    const children = Array.isArray(kids) ? kids.flatMap((kid) => read(kid, depth + 1) ?? []) : [];
    return { type, props, children };
  };
  const nodes = top.flatMap((node) => read(node as UiValue, 1) ?? []);
  if (nodes.length === 0) {
    return null;
  }
  const state: Record<string, UiValue> = {};
  const rawState = root['state'];
  if (isRecord(rawState)) {
    for (const [key, value] of Object.entries(rawState).slice(0, stateKeyMax)) {
      if (uiBindPattern.test(key) && !reservedNames.has(key)) {
        state[key] = value;
      }
    }
  }
  const title =
    typeof root['title'] === 'string' ? root['title'].trim().slice(0, titleMaxLength) : '';
  return { title: title.length > 0 ? title : null, state, nodes };
}

export function uiImageNames(spec: UiSpec): string[] {
  const names: string[] = [];
  const walk = (nodes: readonly UiNode[]): void => {
    for (const node of nodes) {
      const name = node.props['attachment'];
      if (node.type === 'image' && typeof name === 'string') {
        names.push(name);
      }
      walk(node.children);
    }
  };
  walk(spec.nodes);
  return names;
}

export function uiSecretHosts(node: UiNode): string[] | null {
  const hosts = node.props['host'];
  return Array.isArray(hosts) && hosts.every((host) => typeof host === 'string')
    ? (hosts as string[])
    : null;
}

export function uiSecretComputer(node: UiNode): string | null {
  const computer = node.props['computer'];
  return typeof computer === 'string' ? computer : null;
}

export function uiSecretFields(spec: UiSpec): { secret: string; bind: string | null }[] {
  const fields: { secret: string; bind: string | null }[] = [];
  const walk = (nodes: readonly UiNode[]): void => {
    for (const node of nodes) {
      const secret = node.props['secret'];
      if (node.type === 'input' && isUiSecretName(secret)) {
        const bind = node.props['bind'];
        fields.push({ secret, bind: typeof bind === 'string' ? bind : null });
      }
      walk(node.children);
    }
  };
  walk(spec.nodes);
  return fields;
}

export function uiSpecMaps(spec: UiSpec): UiMapData[] {
  const maps: UiMapData[] = [];
  const walk = (nodes: readonly UiNode[]): void => {
    for (const node of nodes) {
      if (node.type === 'map') {
        maps.push(uiMapData(node.props, spec.state));
      } else if (node.type !== 'each') {
        walk(node.children);
      }
    }
  };
  walk(spec.nodes);
  return maps;
}

export type MessageSegment =
  | { readonly kind: 'markdown'; readonly text: string }
  | { readonly kind: 'ui'; readonly source: string; readonly spec: UiSpec | null }
  | { readonly kind: 'app'; readonly source: string; readonly title: string | null }
  | { readonly kind: 'diagram'; readonly source: string }
  | { readonly kind: 'pending'; readonly block: 'ui' | 'app' | 'diagram'; readonly text: string };

const openFence = /^ {0,3}(`{3,}|~{3,})fauve-(ui|app)(?:[ \t]+(.*?))?[ \t]*$/;
const openDiagram = /^ {0,3}(`{3,}|~{3,})mermaid[ \t]*$/;
export const diagramSourceMaxLength = 20_000;

function closingFence(fence: string): RegExp {
  return new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`);
}

export function firstMermaidBlock(text: string): string | null {
  const lines = text.split('\n');
  for (let at = 0; at < lines.length; at += 1) {
    const open = openDiagram.exec(lines[at] ?? '');
    if (open === null) {
      continue;
    }
    const fence = open[1];
    if (fence === undefined) {
      return null;
    }
    const closes = closingFence(fence);
    const body: string[] = [];
    for (let index = at + 1; index < lines.length; index += 1) {
      const line = lines[index] ?? '';
      if (closes.test(line)) {
        const source = body.join('\n').trim();
        return source.length === 0 || source.length > diagramSourceMaxLength ? null : source;
      }
      body.push(line);
    }
    return null;
  }
  return null;
}

export function splitInterfaces(text: string): MessageSegment[] {
  if (!text.includes('fauve-') && !text.includes('mermaid')) {
    return [{ kind: 'markdown', text }];
  }
  const lines = text.split(/\r?\n/);
  const segments: MessageSegment[] = [];
  let markdown: string[] = [];
  const flush = (): void => {
    const joined = markdown.join('\n');
    if (joined.trim().length > 0) {
      segments.push({ kind: 'markdown', text: joined });
    }
    markdown = [];
  };
  let at = 0;
  let outer: RegExp | null = null;
  while (at < lines.length) {
    const line = lines[at] ?? '';
    const open = outer === null ? openFence.exec(line) : null;
    const diagram = outer === null && open === null ? openDiagram.exec(line) : null;
    const fence = open?.[1] ?? diagram?.[1] ?? null;
    if (fence === null) {
      if (outer !== null) {
        if (outer.test(line)) {
          outer = null;
        }
      } else {
        const other = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (other !== undefined) {
          outer = closingFence(other);
        }
      }
      markdown.push(line);
      at += 1;
      continue;
    }
    const block = diagram !== null ? 'diagram' : open?.[2] === 'app' ? 'app' : 'ui';
    const close = closingFence(fence);
    const end = lines.findIndex((candidate, index) => index > at && close.test(candidate));
    flush();
    if (end === -1) {
      segments.push({ kind: 'pending', block, text: lines.slice(at).join('\n') });
      break;
    }
    const source = lines.slice(at + 1, end).join('\n');
    if (block === 'ui') {
      segments.push({ kind: 'ui', source, spec: parseUiSpec(source) });
    } else if (block === 'app') {
      const title = (open?.[3] ?? '').trim().slice(0, titleMaxLength);
      segments.push({ kind: 'app', source, title: title.length > 0 ? title : null });
    } else if (source.length <= diagramSourceMaxLength) {
      segments.push({ kind: 'diagram', source });
    } else {
      segments.push({ kind: 'markdown', text: lines.slice(at, end + 1).join('\n') });
    }
    at = end + 1;
  }
  flush();
  return segments;
}

export function withoutInterfaces(text: string): string {
  if (!text.includes('fauve-') && !text.includes('mermaid')) {
    return text;
  }
  return splitInterfaces(text)
    .map((segment) => {
      switch (segment.kind) {
        case 'markdown':
          return segment.text;
        case 'ui':
          return `[Interactive: ${segment.spec?.title ?? 'answer'}]`;
        case 'app':
          return `[App: ${segment.title ?? 'interactive app'}]`;
        case 'diagram':
          return '[Diagram]';
        default:
          return segment.block === 'app'
            ? '[App]'
            : segment.block === 'diagram'
              ? '[Diagram]'
              : '[Interactive answer]';
      }
    })
    .join('\n');
}

export type YoutubeVideo = { readonly id: string; readonly start: number };

const youtubeIdPattern = /^[A-Za-z0-9_-]{11}$/;
const youtubeHosts = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

function startSeconds(value: string | null): number {
  if (value === null) {
    return 0;
  }
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value.trim());
  if (parts === null) {
    return 0;
  }
  const [hours, minutes, seconds] = [parts[1], parts[2], parts[3]].map((part) =>
    part === undefined ? 0 : Number(part),
  ) as [number, number, number];
  const total = hours * 3600 + minutes * 60 + seconds;
  return total <= 86_400 ? total : 0;
}

const phoneCharacters = /^\+?[0-9 ().-]+$/;

export function telUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.slice(0, 4).toLowerCase() !== 'tel:') {
    return null;
  }
  let number: string;
  try {
    number = decodeURIComponent(trimmed.slice(4)).trim();
  } catch {
    return null;
  }
  if (!phoneCharacters.test(number)) {
    return null;
  }
  const digits = number.replace(/[^0-9]/g, '');
  if (digits.length < 3 || digits.length > 15) {
    return null;
  }
  return `tel:${number.startsWith('+') ? '+' : ''}${digits}`;
}

export function safeLinkUrl(value: string): string | null {
  const checked = telUrl(value) ?? mailUrl(value);
  if (checked !== null) {
    return checked;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

const atext = "A-Za-z0-9!#$%&'*+/=?^_`{|}~-";
const messageIdPattern = new RegExp(
  `^(?!-)[.${atext}]{1,200}@(?:[.${atext}]{1,200}|\\[[!-Z^-~]{1,200}\\])$`,
);
export const mailMessageIdMaxLength = 400;

export function mailMessageId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  const bare = trimmed.startsWith('<') && trimmed.endsWith('>') ? trimmed.slice(1, -1) : trimmed;
  return bare.length <= mailMessageIdMaxLength && messageIdPattern.test(bare) ? bare : null;
}

export const mailWebUrlMaxLength = 2000;

export function mailWebUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > mailWebUrlMaxLength) {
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

export type UiMail = {
  readonly label: string;
  readonly messageId: string | null;
  readonly webUrl: string | null;
  readonly subject: string;
  readonly from: string;
};

const mailLabelMaxLength = 60;
const mailTextMaxLength = 300;

function mailText(value: unknown, max: number): string | null {
  if (value === undefined) {
    return '';
  }
  if (typeof value !== 'string') {
    return null;
  }
  return (
    value
      // eslint-disable-next-line no-control-regex -- rejects ASCII control characters in URLs and text inputs
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .trim()
      .slice(0, max)
  );
}

export function uiMailView(props: Readonly<Record<string, UiValue>>): UiMail | null {
  const rawId = props['messageId'];
  const rawUrl = props['webUrl'];
  const messageId = rawId === undefined ? null : mailMessageId(rawId);
  const webUrl = rawUrl === undefined ? null : mailWebUrl(rawUrl);
  if ((rawId !== undefined && messageId === null) || (rawUrl !== undefined && webUrl === null)) {
    return null;
  }
  if (messageId === null && webUrl === null) {
    return null;
  }
  const label = mailText(props['label'], mailLabelMaxLength);
  const subject = mailText(props['subject'], mailTextMaxLength);
  const from = mailText(props['from'], mailTextMaxLength);
  if (label === null || subject === null || from === null) {
    return null;
  }
  return { label: label || 'Open in my mail app', messageId, webUrl, subject, from };
}

function mailProps(mail: UiMail): Record<string, UiValue> {
  const props: Record<string, UiValue> = {
    label: mail.label,
    subject: mail.subject,
    from: mail.from,
  };
  if (mail.messageId !== null) {
    props['messageId'] = mail.messageId;
  }
  if (mail.webUrl !== null) {
    props['webUrl'] = mail.webUrl;
  }
  return props;
}

export function youtubeVideo(link: string): YoutubeVideo | null {
  const trimmed = link.trim();
  if (youtubeIdPattern.test(trimmed)) {
    return { id: trimmed, start: 0 };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split('/').filter((part) => part.length > 0);
  let id: string | null = null;
  if (host === 'youtu.be') {
    id = path[0] ?? null;
  } else if (youtubeHosts.has(host)) {
    if (path[0] === 'watch') {
      id = url.searchParams.get('v');
    } else if (['shorts', 'embed', 'live', 'v'].includes(path[0] ?? '')) {
      id = path[1] ?? null;
    }
  }
  if (id === null || !youtubeIdPattern.test(id)) {
    return null;
  }
  return { id, start: startSeconds(url.searchParams.get('t') ?? url.searchParams.get('start')) };
}

const linkPattern = /https?:\/\/[^\s<>()"'`\]]+/g;
export const youtubeCardsMax = 4;

export function youtubeVideos(text: string): YoutubeVideo[] {
  const found: YoutubeVideo[] = [];
  for (const match of text.matchAll(linkPattern)) {
    const video = youtubeVideo(match[0].replace(/[.,;:!?]+$/, ''));
    if (video !== null && !found.some((known) => known.id === video.id)) {
      found.push(video);
      if (found.length === youtubeCardsMax) {
        break;
      }
    }
  }
  return found;
}
