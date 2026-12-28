export type GolemAction =
  | { readonly kind: 'click'; readonly selector: string; readonly waitMs: number }
  | {
      readonly kind: 'type';
      readonly selector: string;
      readonly text: string;
      readonly waitMs: number;
      readonly delay: readonly [number, number];
    };

export type GolemActed =
  | { readonly done: true; readonly label: string; readonly keys: number }
  | { readonly done: false; readonly reason: string };

export async function golemPageAct(action: GolemAction): Promise<GolemActed> {
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const textOf = (element: Element): string =>
    ((element instanceof HTMLElement ? element.innerText : undefined) ?? element.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  const visible = (element: Element): boolean => {
    if (!(element instanceof HTMLElement)) {
      return true;
    }
    if (element.hidden || element.closest('[hidden], [aria-hidden=true]') !== null) {
      return false;
    }
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(element) : null;
    return style === null || (style.visibility !== 'hidden' && style.display !== 'none');
  };
  const interactive =
    'a[href], button, input:not([type=hidden]), select, textarea, summary, label, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [contenteditable=""], [contenteditable=true], [onclick], [tabindex]';

  const byText = (wanted: string, exact: boolean): Element | null => {
    const want = exact ? wanted : wanted.toLowerCase();
    const matches = (element: Element): boolean => {
      const text = exact ? textOf(element) : textOf(element).toLowerCase();
      const value =
        element instanceof HTMLInputElement && ['submit', 'button'].includes(element.type)
          ? element.value
          : '';
      return exact
        ? text === want || value === want
        : text.includes(want) || value.toLowerCase().includes(want);
    };
    const all = [...document.querySelectorAll('body *')].filter(
      (element) => visible(element) && matches(element),
    );
    const inner = all.filter(
      (element) => !all.some((other) => other !== element && element.contains(other)),
    );
    return inner.find((element) => element.closest(interactive) !== null) ?? inner[0] ?? null;
  };
  const find = (selector: string): Element | null => {
    const textRule = /^text=(?:"(.*)"|'(.*)'|(.*))$/s.exec(selector);
    if (textRule !== null) {
      const quoted = textRule[1] ?? textRule[2];
      return byText(quoted ?? textRule[3] ?? '', quoted !== undefined);
    }
    const hasText = /^(.*):has-text\((?:"(.*)"|'(.*)')\)$/s.exec(selector);
    if (hasText !== null) {
      const wanted = (hasText[2] ?? hasText[3] ?? '').toLowerCase();
      try {
        return (
          [...document.querySelectorAll(hasText[1] || '*')].find(
            (element) => visible(element) && textOf(element).toLowerCase().includes(wanted),
          ) ?? null
        );
      } catch {
        return null;
      }
    }
    try {
      const all = [...document.querySelectorAll(selector)];
      return all.find(visible) ?? all[0] ?? byText(selector, false);
    } catch {
      return byText(selector, false);
    }
  };
  const label = (element: Element): string => {
    const name = (
      element.getAttribute('aria-label') ||
      textOf(element) ||
      element.getAttribute('placeholder') ||
      element.getAttribute('name') ||
      ''
    ).slice(0, 80);
    const role = element.getAttribute('role') ?? element.tagName.toLowerCase();
    return name.length > 0 ? `${role} "${name}"` : role;
  };

  let element: Element | null;
  const deadline = Date.now() + action.waitMs;
  for (;;) {
    element = find(action.selector);
    if (element !== null || Date.now() >= deadline) {
      break;
    }
    await pause(100);
  }
  if (element === null) {
    return { done: false, reason: `Nothing on the page matches ${action.selector}.` };
  }
  if (element instanceof HTMLElement && typeof element.scrollIntoView === 'function') {
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  }

  const press = (target: Element): void => {
    const box =
      typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
    const x = box === null ? 0 : Math.round(box.left + box.width / 2);
    const y = box === null ? 0 : Math.round(box.top + box.height / 2);
    const at = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y };
    const Pointer = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    const pointer = { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    target.dispatchEvent(new Pointer('pointerover', pointer));
    target.dispatchEvent(new MouseEvent('mouseover', at));
    target.dispatchEvent(new Pointer('pointermove', pointer));
    target.dispatchEvent(new MouseEvent('mousemove', at));
    target.dispatchEvent(new Pointer('pointerdown', { ...pointer, button: 0, buttons: 1 }));
    target.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 0, buttons: 1, detail: 1 }));
    const focusable = target.closest(
      'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable=true]',
    );
    if (focusable instanceof HTMLElement) {
      focusable.focus();
    }
    target.dispatchEvent(new Pointer('pointerup', { ...pointer, button: 0, buttons: 0 }));
    target.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 0, buttons: 0, detail: 1 }));
  };

  if (action.kind === 'click') {
    press(element);
    if (element instanceof HTMLElement) {
      element.click();
    } else {
      element.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }),
      );
    }
    return { done: true, label: label(element), keys: 0 };
  }

  const fieldTypes = [
    'button',
    'submit',
    'reset',
    'checkbox',
    'radio',
    'file',
    'image',
    'range',
    'color',
  ];
  const field =
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !fieldTypes.includes(element.type))
      ? element
      : null;
  const editable = element instanceof HTMLElement && element.isContentEditable ? element : null;
  if (field === null && editable === null) {
    return { done: false, reason: `${label(element)} is not a text field.` };
  }
  if (field !== null && (field.disabled || field.readOnly)) {
    return { done: false, reason: `${label(element)} cannot be edited.` };
  }
  press(element);
  const target: HTMLElement = field ?? (editable as HTMLElement);
  if (document.activeElement !== target) {
    target.focus();
  }

  const exec = (command: string, value?: string): boolean => {
    try {
      return (
        typeof document.execCommand === 'function' && document.execCommand(command, false, value)
      );
    } catch {
      return false;
    }
  };
  const setValue = (input: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
    const proto =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter === undefined) {
      input.value = value;
    } else {
      setter.call(input, value);
    }
  };
  const inputEvent = (type: 'beforeinput' | 'input', inputType: string, data: string | null) =>
    typeof InputEvent === 'function'
      ? new InputEvent(type, {
          bubbles: true,
          cancelable: type === 'beforeinput',
          composed: true,
          inputType,
          data,
        })
      : new Event(type, { bubbles: true, cancelable: type === 'beforeinput', composed: true });
  const caret = (input: HTMLInputElement | HTMLTextAreaElement): [number, number] => {
    try {
      return [input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length];
    } catch {
      return [input.value.length, input.value.length];
    }
  };
  const edit = (inputType: string, data: string): void => {
    const before = field?.value ?? editable?.textContent ?? '';
    const command =
      inputType === 'insertText'
        ? 'insertText'
        : inputType === 'insertLineBreak'
          ? 'insertLineBreak'
          : 'delete';
    if (exec(command, data) && (field?.value ?? editable?.textContent ?? '') !== before) {
      return;
    }
    if (
      !target.dispatchEvent(inputEvent('beforeinput', inputType, data.length > 0 ? data : null))
    ) {
      return;
    }
    if (field !== null) {
      const [start, end] = caret(field);
      const from =
        inputType === 'deleteContentBackward' && start === end ? Math.max(0, start - 1) : start;
      const next = `${field.value.slice(0, from)}${data}${field.value.slice(end)}`;
      setValue(field, next);
      try {
        field.setSelectionRange(from + data.length, from + data.length);
      } catch {
        // An email or number field has no selection.
      }
    } else if (editable !== null) {
      const selection = window.getSelection();
      const range = selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      if (range === null) {
        editable.append(data);
      } else {
        range.deleteContents();
        if (data.length > 0) {
          const node = document.createTextNode(data);
          range.insertNode(node);
          range.setStartAfter(node);
          range.collapse(true);
        }
      }
    }
    target.dispatchEvent(inputEvent('input', inputType, data.length > 0 ? data : null));
  };
  const keyOf = (char: string) => {
    const upper = char.toUpperCase();
    const letter = /^[a-z]$/i.test(char);
    const digit = /^[0-9]$/.test(char);
    const shifted = (letter && char === upper) || '~!@#$%^&*()_+{}|:"<>?'.includes(char);
    const named: Readonly<Record<string, [string, string, number]>> = {
      ' ': [' ', 'Space', 32],
      '\n': ['Enter', 'Enter', 13],
      '\t': ['Tab', 'Tab', 9],
      Backspace: ['Backspace', 'Backspace', 8],
    };
    const fixed = named[char];
    if (fixed !== undefined) {
      return { key: fixed[0], code: fixed[1], keyCode: fixed[2], shiftKey: false };
    }
    return {
      key: char,
      code: letter ? `Key${upper}` : digit ? `Digit${char}` : '',
      keyCode: letter ? upper.charCodeAt(0) : digit ? char.charCodeAt(0) : 0,
      shiftKey: shifted,
    };
  };
  const key = (
    k: {
      key: string;
      code: string;
      keyCode: number;
      shiftKey: boolean;
      ctrlKey?: boolean;
      metaKey?: boolean;
    },
    then: () => void,
    printable: string | null,
  ): void => {
    const init = {
      key: k.key,
      code: k.code,
      keyCode: k.keyCode,
      which: k.keyCode,
      shiftKey: k.shiftKey,
      ctrlKey: k.ctrlKey === true,
      metaKey: k.metaKey === true,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    const allowed = target.dispatchEvent(new KeyboardEvent('keydown', init));
    if (allowed && printable !== null) {
      target.dispatchEvent(
        new KeyboardEvent('keypress', { ...init, charCode: printable.charCodeAt(0) }),
      );
    }
    if (allowed) {
      then();
    }
    target.dispatchEvent(new KeyboardEvent('keyup', init));
  };
  const wait = async (): Promise<void> => {
    const [low, high] = action.delay;
    await pause(Math.round(low + Math.random() * Math.max(0, high - low)));
  };

  const current = field?.value ?? editable?.textContent ?? '';
  let keys = 0;
  if (current.length > 0) {
    if (field !== null) {
      try {
        field.select();
      } catch {
        // Kept as it is.
      }
    } else if (editable !== null) {
      const range = document.createRange();
      range.selectNodeContents(editable);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
    key({ ...keyOf('Backspace') }, () => edit('deleteContentBackward', ''), null);
    keys += 1;
  }
  for (const char of Array.from(action.text)) {
    await wait();
    if (char === '\n') {
      if (field instanceof HTMLInputElement) {
        continue;
      }
      key(keyOf('\n'), () => edit('insertLineBreak', '\n'), '\r');
    } else {
      key(keyOf(char), () => edit('insertText', char), char);
    }
    keys += 1;
  }
  target.dispatchEvent(new Event('change', { bubbles: true }));
  return { done: true, label: label(element), keys };
}

export function golemPageRead(max: number): { url: string; title: string; text: string } {
  const body = document.body;
  const text = ((body?.innerText ?? body?.textContent ?? '') as string).replace(/\n{3,}/g, '\n\n');
  return { url: location.href, title: document.title.slice(0, 500), text: text.slice(0, max) };
}

export function golemPageQuiet(input: {
  quietMs: number;
  capMs: number;
}): Promise<{ quiet: boolean }> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(done(true), input.quietMs);
    });
    const cap = setTimeout(done(false), input.capMs);
    function done(quiet: boolean) {
      return () => {
        observer.disconnect();
        clearTimeout(timer);
        clearTimeout(cap);
        resolve({ quiet });
      };
    }
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    timer = setTimeout(done(true), input.quietMs);
  });
}

export function golemPageMute(): { muted: number } {
  const marked = '__fauveMuted';
  const stop = (media: HTMLMediaElement): void => {
    media.muted = true;
    media.autoplay = false;
    if (!media.paused) {
      media.pause();
    }
  };
  const all = [...document.querySelectorAll('audio, video')] as HTMLMediaElement[];
  all.forEach(stop);
  const holder = window as unknown as Record<string, boolean>;
  if (holder[marked] !== true) {
    holder[marked] = true;
    document.addEventListener(
      'play',
      (event) => {
        const media = event.target;
        const owner = (navigator as Navigator & { userActivation?: { isActive: boolean } })
          .userActivation;
        if (media instanceof HTMLMediaElement && owner?.isActive !== true) {
          stop(media);
        }
      },
      true,
    );
  }
  return { muted: all.length };
}
