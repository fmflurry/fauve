import { Pipe, type PipeTransform } from '@angular/core';
import {
  boardTagName,
  botNameMaxLength,
  cardMentions,
  readCoderSessionTitle,
  sketchTagName,
  splitMentions,
} from '@fauve/shared';
import DOMPurify from 'dompurify';
import { Marked, type Tokens } from 'marked';
import { locale, translate } from '@/core/i18n';
import { harnessLogoClass } from '../harness-logo.directive';

export const sketchChip = 'sketch-tag';
export const boardChip = 'board-tag';

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let botNames: readonly string[] = [];
let sketchNames: readonly string[] = [];
let boardNames: readonly string[] = [];
let mentionNames: readonly string[] = [];
let renderHtml = true;
let namesLookedUp = false;

const longBlockLines = 25;

const parser = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    image: ({ text }) => escape(text),
    html: ({ text }) => (renderHtml ? text : escape(text)),
    code: ({ text, lang }): string => {
      const markdown =
        /^(md|markdown)$/i.test(lang ?? '') ||
        (!lang && /^# \S/m.test(text) && /^#{2,6} \S/m.test(text));
      return `<pre><code${markdown ? ' data-md=""' : ''}>${escape(text)}</code></pre>`;
    },
  },
  extensions: [
    {
      name: 'cardMention',
      level: 'inline',
      start: (src: string) => src.indexOf('@'),
      tokenizer(src): Tokens.Generic | undefined {
        if (this.lexer.state.inLink || !src.startsWith('@card/')) {
          return undefined;
        }
        const first = cardMentions(src.slice(0, 420))[0];
        return first === undefined || !src.startsWith(first.raw)
          ? undefined
          : {
              type: 'cardMention',
              raw: first.raw,
              project: first.project,
              card: first.card,
            };
      },
      renderer: (token) =>
        `<span class="card-mention" role="link" tabindex="0">${escape(token.raw)}</span>`,
    },
    {
      name: 'mention',
      level: 'inline',
      start: (src: string) => {
        const at = src.indexOf('@');
        return at === -1 ? undefined : at;
      },
      tokenizer(src, tokens): Tokens.Generic | undefined {
        const before = tokens.at(-1)?.raw.at(-1) ?? '';
        if (!src.startsWith('@') || this.lexer.state.inLink || /[\p{L}\p{N}_]/u.test(before)) {
          return undefined;
        }
        namesLookedUp = true;
        const first = splitMentions(src.slice(0, botNameMaxLength + 2), mentionNames)[0];
        return first === undefined || !('mention' in first)
          ? undefined
          : {
              type: 'mention',
              raw: first.raw,
              chip: botNames.includes(first.mention)
                ? 'mention'
                : sketchNames.includes(first.mention)
                  ? sketchChip
                  : boardNames.includes(first.mention)
                    ? boardChip
                    : 'mention',
            };
      },
      renderer: (token) =>
        `<span class="${token['chip'] === undefined ? 'mention' : String(token['chip'])}" role="link" tabindex="0">${escape(token.raw)}</span>`,
    },
  ],
});

const purifier = DOMPurify();
purifier.addHook('uponSanitizeAttribute', (node, data) => {
  if (
    node.nodeName === 'SPAN' &&
    data.attrName === 'class' &&
    (data.attrValue === 'mention' ||
      data.attrValue === 'card-mention' ||
      data.attrValue === sketchChip ||
      data.attrValue === boardChip)
  ) {
    data.forceKeepAttr = true;
  }
});
const purify = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['img', 'picture', 'video', 'audio', 'source', 'track', 'embed', 'object', 'style'],
  FORBID_ATTR: ['class', 'style', 'srcset', 'background', 'poster'],
};

function element(tag: string, name: string, label = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = name;
  node.textContent = label;
  return node;
}

function hidesText(text: string): boolean {
  const tokens = parser.lexer(text);
  let found = Object.keys(tokens.links).length > 0;
  parser.walkTokens(tokens, (token) => {
    found ||= token.type === 'link' || token.type === 'image';
  });
  return found;
}

function decorate(code: Element, depth: number): void {
  const source = code.parentElement;
  const text = code.textContent ?? '';
  if (!source || source.textContent !== text) return;
  const markdown = depth === 0 && code.hasAttribute('data-md');
  const previewing = markdown && !(renderHtml && text.includes('<')) && !hidesText(text);
  const block = element('div', previewing ? 'code-block previewing' : 'code-block');
  const tools = (): HTMLElement => {
    const row = element('span', 'code-tools');
    const buttons = markdown ? [['md-toggle', previewing ? 'Raw' : 'Preview']] : [];
    for (const [name, label] of [...buttons, ['code-copy', 'Copy']]) {
      const button = element('span', name, label);
      button.setAttribute('role', 'button');
      button.tabIndex = 0;
      row.append(button);
    }
    return row;
  };
  const pre = document.createElement('pre');
  const fresh = document.createElement('code');
  fresh.textContent = text;
  pre.append(fresh);
  source.replaceWith(block);
  block.append(tools(), pre);
  if (markdown) {
    const preview = element('div', 'md-preview');
    preview.innerHTML = render(text, depth + 1);
    block.append(preview);
  }
  if (text.split('\n').length > longBlockLines) block.append(tools());
}

function scrollBox(table: Element): void {
  const box = element('div', 'table-scroll');
  table.replaceWith(box);
  box.append(table);
}

// A coordinator may include several worker reports after its own answer.
function decorateSessions(body: DocumentFragment): void {
  for (const paragraph of Array.from(body.children)) {
    if (paragraph.tagName !== 'P' || paragraph.childElementCount) continue;
    const session = readCoderSessionTitle(paragraph.textContent);
    if (!session) continue;

    const card = element('div', 'coder-session');
    const head = element('div', 'coder-head');
    const project = element('strong', 'coder-project', session.project);
    project.title = translate('Project');
    const host = element('span', 'coder-host');
    host.append(
      element('span', 'coder-location', session.location),
      element('b', 'coder-machine', session.machine),
    );
    if (session.tmux) host.append(element('span', 'coder-tmux', 'tmux'));
    head.append(project, host);

    const settings = element('dl', 'coder-settings');
    const field = (name: string, label: string, value: string) => {
      const item = element('div', name);
      const description = element('dd', 'coder-value', value);
      item.append(element('dt', 'coder-label', label), description);
      settings.append(item);
      return description;
    };
    const logo = element('span', harnessLogoClass(session.agent));
    logo.setAttribute('aria-hidden', 'true');
    field('coder-harness', translate('Harness'), session.agent).prepend(logo);
    field('coder-model', translate('Model'), session.model ?? translate('Agent default'));
    if (session.effort) field('coder-effort', translate('Effort'), session.effort);
    card.append(head, settings);
    paragraph.replaceWith(card);
  }
}

function render(text: string, depth = 0): string {
  const template = document.createElement('template');
  template.innerHTML = purifier.sanitize(parser.parse(text, { async: false }).trim(), purify);
  if (renderHtml && depth === 0 && text.includes(' · ')) decorateSessions(template.content);
  template.content.querySelectorAll('table').forEach(scrollBox);
  template.content.querySelectorAll('pre > code').forEach((code) => decorate(code, depth));
  return template.innerHTML;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left === right || (left.length === right.length && left.every((v, i) => v === right[i]));
}

@Pipe({ name: 'markdown' })
export class MarkdownPipe implements PipeTransform {
  private cached: {
    text: string;
    html: boolean;
    language: string;
    tagged: boolean;
    names: readonly string[];
    sketches: readonly string[];
    boards: readonly string[];
    drawn: string;
  } | null = null;

  transform(
    text: string,
    names: readonly string[] = [],
    html = true,
    sketches: readonly string[] = [],
    boards: readonly string[] = [],
  ): string {
    // A golem, sketch or board created elsewhere changes the names given to every message shown.
    const language = locale();
    const hit = this.cached;
    if (
      hit !== null &&
      hit.text === text &&
      hit.html === html &&
      hit.language === language &&
      (!hit.tagged ||
        (sameList(hit.names, names) &&
          sameList(hit.sketches, sketches) &&
          sameList(hit.boards, boards)))
    ) {
      return hit.drawn;
    }
    botNames = names;
    sketchNames = sketches.map(sketchTagName);
    boardNames = boards.map(boardTagName);
    mentionNames = [...botNames, ...sketchNames, ...boardNames];
    renderHtml = html;
    namesLookedUp = false;
    try {
      const drawn = render(text);
      this.cached = {
        text,
        html,
        language,
        tagged: namesLookedUp,
        names: namesLookedUp ? [...names] : [],
        sketches: namesLookedUp ? [...sketches] : [],
        boards: namesLookedUp ? [...boards] : [],
        drawn,
      };
      return drawn;
    } finally {
      botNames = [];
      sketchNames = [];
      boardNames = [];
      mentionNames = [];
      renderHtml = true;
    }
  }
}
