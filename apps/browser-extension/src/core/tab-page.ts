import type { TabTarget } from '@fauve/shared';

export const interactiveSelector =
  "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=option], [role=switch], [role=textbox], [role=combobox], [role=searchbox], [contenteditable=''], [contenteditable=true]";

export type SnapshotInput = {
  readonly text: number;
  readonly elements: number;
  readonly interactive: string;
};

export type PageSnapshot = {
  readonly title: string;
  readonly url: string;
  readonly elements: string;
  readonly count: number;
  readonly text: string;
  readonly scrollY: number;
  readonly height: number;
  readonly viewport: number;
};

export const refAttribute = 'data-fauve-ref';

export function pageSnapshot(input: SnapshotInput): PageSnapshot {
  const marker = 'data-fauve-ref';
  for (const old of document.querySelectorAll(`[${marker}]`)) {
    old.removeAttribute(marker);
  }
  const clean = (value: string, max: number): string => {
    const text = value.replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  };
  const refs = new Map<string, WeakRef<Element>>();
  Reflect.set(globalThis, '__fauveRefs', refs);
  const lines: string[] = [];
  let count = 0;
  for (const element of document.querySelectorAll(input.interactive)) {
    if (count >= input.elements) {
      break;
    }
    if (!(element instanceof HTMLElement)) {
      continue;
    }
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const laidOut = box.width > 0 || box.height > 0 || element.getClientRects().length > 0;
    const hidden =
      style.visibility === 'hidden' ||
      style.display === 'none' ||
      element.hidden ||
      (!laidOut && document.body.getClientRects().length > 0);
    if (hidden) {
      continue;
    }
    count += 1;
    const ref = `e${count}`;
    refs.set(ref, new WeakRef(element));
    element.setAttribute(marker, ref);
    const field = element instanceof HTMLInputElement ? element : null;
    const tag = element.tagName.toLowerCase();
    const role =
      element.getAttribute('role') ?? (tag === 'a' ? 'link' : field ? `input ${field.type}` : tag);
    const autocomplete = (element.getAttribute('autocomplete') ?? '').split(/\s+/);
    const password = field?.type === 'password';
    const payment = autocomplete.some((token) => token.startsWith('cc-'));
    const name = clean(
      element.getAttribute('aria-label') ||
        (field?.labels?.[0]?.textContent ?? '') ||
        element.innerText ||
        element.textContent ||
        element.getAttribute('placeholder') ||
        element.getAttribute('title') ||
        (field && (field.type === 'submit' || field.type === 'button') ? field.value : ''),
      120,
    );
    let value = '';
    if (
      field &&
      !password &&
      !payment &&
      !['submit', 'button', 'checkbox', 'radio'].includes(field.type)
    ) {
      value = clean(field.value, 80);
    } else if (element instanceof HTMLTextAreaElement && !payment) {
      value = clean(element.value, 80);
    } else if (element instanceof HTMLSelectElement) {
      value = clean(element.selectedOptions[0]?.text ?? '', 80);
    }
    const flags = [
      password ? 'password field' : '',
      payment ? 'payment field' : '',
      field?.checked === true ? 'checked' : '',
      element.matches(':disabled') ? 'disabled' : '',
    ].filter((flag) => flag.length > 0);
    const href = element instanceof HTMLAnchorElement ? ` -> ${element.href.slice(0, 200)}` : '';
    lines.push(
      `[${ref}] ${role} "${name}"${value.length > 0 ? ` value="${value}"` : ''}${
        flags.length > 0 ? ` (${flags.join(', ')})` : ''
      }${href}`,
    );
  }
  const body = document.body;
  const raw = (body?.innerText || body?.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  return {
    title: document.title,
    url: location.href,
    elements: lines.join('\n'),
    count,
    text: raw.length > input.text ? `${raw.slice(0, input.text)}…` : raw,
    scrollY: Math.round(window.scrollY),
    height: document.documentElement.scrollHeight,
    viewport: window.innerHeight,
  };
}

export type LocateInput = {
  readonly target: TabTarget;
  readonly focus: boolean;
  readonly interactive: string;
};

export type Located =
  | {
      readonly found: true;
      readonly x: number;
      readonly y: number;
      readonly label: string;
      readonly secret: boolean;
    }
  | { readonly found: false; readonly reason: string };

export function pageLocate(input: LocateInput): Located {
  const target = input.target;
  const isSecret = (candidate: Element): boolean =>
    (candidate instanceof HTMLInputElement && candidate.type === 'password') ||
    (candidate.getAttribute('autocomplete') ?? '')
      .split(/\s+/)
      .some((token) => token.startsWith('cc-'));
  const nameOf = (element: Element): string =>
    (
      element.getAttribute('aria-label') ||
      (element instanceof HTMLElement ? element.innerText || element.textContent : '') ||
      (element instanceof HTMLInputElement
        ? (isSecret(element) ? '' : element.value) || element.placeholder
        : '') ||
      element.getAttribute('title') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();
  let element: Element | null = null;
  if ('ref' in target) {
    const refs = Reflect.get(globalThis, '__fauveRefs') as
      Map<string, WeakRef<Element>> | undefined;
    const found = refs?.get(target.ref)?.deref();
    element = found?.isConnected === true ? found : null;
    if (element === null && refs === undefined) {
      const marked = [...document.querySelectorAll('[data-fauve-ref]')].filter(
        (candidate) => candidate.getAttribute('data-fauve-ref') === target.ref,
      );
      element = marked.length === 1 ? (marked[0] ?? null) : null;
    }
    if (element === null) {
      return {
        found: false,
        reason: `No element has the ref ${target.ref} any more. Take a new snapshot.`,
      };
    }
  } else if ('css' in target) {
    try {
      element = document.querySelector(target.css);
    } catch {
      return { found: false, reason: 'The CSS selector is not valid.' };
    }
  } else if ('text' in target) {
    const wanted = target.text.replace(/\s+/g, ' ').trim().toLowerCase();
    let loose: Element | null = null;
    for (const candidate of document.querySelectorAll(input.interactive)) {
      const name = nameOf(candidate).toLowerCase();
      if (name === wanted) {
        element = candidate;
        break;
      }
      if (loose === null && name.includes(wanted)) {
        loose = candidate;
      }
    }
    element ??= loose;
    if (element === null && document.body !== null) {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (parent !== null && (node.textContent ?? '').toLowerCase().includes(wanted)) {
          element = parent.closest(input.interactive) ?? parent;
          break;
        }
      }
    }
  } else {
    element = document.elementFromPoint(target.x, target.y);
  }
  if (element === null) {
    return { found: false, reason: 'No element matches. Take a new snapshot.' };
  }
  let x: number;
  let y: number;
  if ('x' in target) {
    x = target.x;
    y = target.y;
  } else {
    element.scrollIntoView?.({ block: 'center', inline: 'center' });
    const box = element.getBoundingClientRect();
    x = box.left + box.width / 2;
    y = box.top + box.height / 2;
  }
  let secret = isSecret(element);
  if (input.focus && element instanceof HTMLElement) {
    const fields = "input, textarea, select, [contenteditable=''], [contenteditable=true]";
    const field = element.matches(fields)
      ? element
      : (element.querySelector<HTMLElement>(fields) ?? element);
    secret = secret || isSecret(field);
    field.focus();
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      field.select();
    } else if (field.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(field);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }
  const role = element.getAttribute('role') ?? element.tagName.toLowerCase();
  const name = nameOf(element).slice(0, 80);
  return {
    found: true,
    x: Math.round(x),
    y: Math.round(y),
    label: name.length > 0 ? `${role} "${name}"` : role,
    secret,
  };
}

export function pageViewport(_input: null): {
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly page: number;
} {
  return {
    y: Math.round(window.scrollY),
    width: window.innerWidth,
    height: window.innerHeight,
    page: document.documentElement.scrollHeight,
  };
}

export function pageHasText(text: string): { readonly found: boolean } {
  const body = document.body;
  return {
    found: (body?.innerText || body?.textContent || '').toLowerCase().includes(text.toLowerCase()),
  };
}

export function snapshotText(snapshot: PageSnapshot, limit: number): string {
  const text = [
    `Title: ${snapshot.title}`,
    `URL: ${snapshot.url}`,
    `Scroll: ${snapshot.scrollY} of ${Math.max(0, snapshot.height - snapshot.viewport)} px.`,
    '',
    `Interactive elements (${snapshot.count}); aim at one with {"ref":"e1"}:`,
    snapshot.elements.length > 0 ? snapshot.elements : '(none)',
    '',
    'Page text:',
    snapshot.text,
  ].join('\n');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}
