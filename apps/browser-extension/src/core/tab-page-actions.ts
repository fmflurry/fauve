import type { KeyEvent } from './tab-keys';

export type PageAction =
  | { readonly kind: 'click'; readonly x: number; readonly y: number }
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'key'; readonly key: KeyEvent }
  | { readonly kind: 'scroll'; readonly dx: number; readonly dy: number };

export type PageActed =
  | { readonly done: true; readonly label: string }
  | { readonly done: false; readonly reason: string };

export function pageAct(action: PageAction): PageActed {
  const focusable =
    "a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex='-1']), [contenteditable=''], [contenteditable=true]";
  const isTextField = (
    element: Element | null,
  ): element is HTMLInputElement | HTMLTextAreaElement =>
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement &&
      ![
        'button',
        'submit',
        'reset',
        'checkbox',
        'radio',
        'file',
        'image',
        'range',
        'color',
      ].includes(element.type));
  const editable = (element: Element | null): element is HTMLElement =>
    element instanceof HTMLElement && element.isContentEditable;
  const fire = (target: EventTarget, event: Event) => target.dispatchEvent(event);
  const inputEvent = (inputType: string, data: string | null) =>
    typeof InputEvent === 'function'
      ? new InputEvent('input', { bubbles: true, composed: true, inputType, data })
      : new Event('input', { bubbles: true, composed: true });
  const exec = (command: string, value?: string): boolean => {
    try {
      return typeof document.execCommand === 'function'
        ? document.execCommand(command, false, value)
        : false;
    } catch {
      return false;
    }
  };

  const insert = (target: Element | null, text: string): boolean => {
    if (isTextField(target)) {
      const before = target.value;
      if (exec(text.length > 0 ? 'insertText' : 'delete', text) && target.value !== before) {
        return true;
      }
      let start: number | null = null;
      let end: number | null = null;
      try {
        start = target.selectionStart;
        end = target.selectionEnd;
      } catch {
        // An email or number field has no selection: it is replaced whole, as the locate selected it.
      }
      const from = start ?? 0;
      const to = end ?? before.length;
      target.value = `${before.slice(0, from)}${text}${before.slice(to)}`;
      try {
        target.setSelectionRange(from + text.length, from + text.length);
      } catch {
        // No selection on this kind of field.
      }
      fire(target, inputEvent(text.length > 0 ? 'insertText' : 'deleteContentBackward', text));
      fire(target, new Event('change', { bubbles: true }));
      return true;
    }
    if (editable(target)) {
      if (exec(text.length > 0 ? 'insertText' : 'delete', text)) {
        return true;
      }
      const selection = window.getSelection();
      const range = selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      if (range === null) {
        target.append(text);
      } else {
        range.deleteContents();
        if (text.length > 0) {
          const node = document.createTextNode(text);
          range.insertNode(node);
          range.setStartAfter(node);
          range.collapse(true);
        }
      }
      fire(target, inputEvent(text.length > 0 ? 'insertText' : 'deleteContentBackward', text));
      return true;
    }
    return false;
  };

  const deleteOne = (target: HTMLInputElement | HTMLTextAreaElement, forward: boolean) => {
    let start: number | null = null;
    let end: number | null = null;
    try {
      start = target.selectionStart;
      end = target.selectionEnd;
    } catch {
      // No caret: the whole value goes.
    }
    if (start !== null && end !== null && start === end) {
      try {
        target.setSelectionRange(
          forward ? start : Math.max(0, start - 1),
          forward ? start + 1 : start,
        );
      } catch {
        // Kept as it is.
      }
    }
    insert(target, '');
  };

  const label = (element: Element): string => {
    const name = (
      element.getAttribute('aria-label') ||
      (element instanceof HTMLElement ? element.innerText || element.textContent : '') ||
      element.getAttribute('title') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    const role = element.getAttribute('role') ?? element.tagName.toLowerCase();
    return name.length > 0 ? `${role} "${name}"` : role;
  };

  if (action.kind === 'click') {
    const element =
      typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(action.x, action.y)
        : null;
    if (element === null) {
      return { done: false, reason: 'Nothing is at that point of the page. Take a new snapshot.' };
    }
    const at = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: action.x,
      clientY: action.y,
      button: 0,
    };
    const Pointer = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    fire(element, new Pointer('pointerdown', { ...at, buttons: 1, pointerType: 'mouse' }));
    fire(element, new MouseEvent('mousedown', { ...at, buttons: 1 }));
    const target = element.closest(focusable);
    if (target instanceof HTMLElement) {
      target.focus();
    }
    fire(element, new Pointer('pointerup', { ...at, buttons: 0, pointerType: 'mouse' }));
    fire(element, new MouseEvent('mouseup', { ...at, buttons: 0 }));
    if (element instanceof HTMLElement) {
      element.click();
    } else {
      fire(element, new MouseEvent('click', at));
    }
    return { done: true, label: label(element) };
  }

  if (action.kind === 'type') {
    const field = document.activeElement;
    if (field === null || field === document.body || !insert(field, action.text)) {
      return { done: false, reason: 'No text field has the focus. Take a new snapshot.' };
    }
    return { done: true, label: label(field) };
  }

  if (action.kind === 'scroll') {
    const x = Math.round(window.innerWidth / 2);
    const y = Math.round(window.innerHeight / 2);
    let box: Element | null =
      typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
    while (box !== null && box !== document.body && box !== document.documentElement) {
      const style = getComputedStyle(box);
      const canY =
        action.dy !== 0 &&
        /(auto|scroll|overlay)/.test(style.overflowY) &&
        box.scrollHeight > box.clientHeight;
      const canX =
        action.dx !== 0 &&
        /(auto|scroll|overlay)/.test(style.overflowX) &&
        box.scrollWidth > box.clientWidth;
      if (canY || canX) {
        box.scrollBy({ left: action.dx, top: action.dy, behavior: 'instant' });
        return { done: true, label: label(box) };
      }
      box = box.parentElement;
    }
    window.scrollBy({ left: action.dx, top: action.dy, behavior: 'instant' });
    return { done: true, label: 'page' };
  }

  const key = action.key;
  const target = document.activeElement ?? document.body;
  const init = {
    key: key.key,
    code: key.code,
    keyCode: key.windowsVirtualKeyCode,
    which: key.windowsVirtualKeyCode,
    altKey: (key.modifiers & 1) !== 0,
    ctrlKey: (key.modifiers & 2) !== 0,
    metaKey: (key.modifiers & 4) !== 0,
    shiftKey: (key.modifiers & 8) !== 0,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
  const allowed = fire(target, new KeyboardEvent('keydown', init));
  if (allowed && key.text !== undefined) {
    fire(
      target,
      new KeyboardEvent('keypress', {
        ...init,
        charCode: key.text.charCodeAt(0),
      }),
    );
  }
  if (allowed) {
    const shortcut = init.ctrlKey || init.metaKey;
    if (key.key === 'Enter' && !shortcut) {
      if (target instanceof HTMLInputElement && isTextField(target)) {
        const form = target.form;
        if (form !== null) {
          if (typeof form.requestSubmit === 'function') {
            form.requestSubmit();
          } else {
            form.submit();
          }
        }
      } else if (target instanceof HTMLTextAreaElement || editable(target)) {
        insert(target, '\n');
      } else if (target instanceof HTMLElement && target.matches('a[href], button, summary')) {
        target.click();
      }
    } else if (key.key === 'Tab' && !shortcut) {
      const all = [...document.querySelectorAll<HTMLElement>(focusable)].filter(
        (element) => !element.hidden,
      );
      const index = target instanceof HTMLElement ? all.indexOf(target) : -1;
      const next = init.shiftKey
        ? all[index <= 0 ? all.length - 1 : index - 1]
        : all[index + 1 >= all.length ? 0 : index + 1];
      next?.focus();
    } else if ((key.key === 'Backspace' || key.key === 'Delete') && isTextField(target)) {
      deleteOne(target, key.key === 'Delete');
    } else if ((key.key === 'Backspace' || key.key === 'Delete') && editable(target)) {
      exec(key.key === 'Delete' ? 'forwardDelete' : 'delete');
    } else if (shortcut && key.key.toLowerCase() === 'a' && isTextField(target)) {
      target.select();
    } else if (key.text !== undefined && (isTextField(target) || editable(target))) {
      insert(target, key.text);
    } else if (
      key.key === ' ' &&
      target instanceof HTMLElement &&
      target.matches('button, summary, input[type=checkbox], input[type=radio]')
    ) {
      target.click();
    } else if (!isTextField(target) && !editable(target)) {
      const page = window.innerHeight * 0.9;
      const moves: Readonly<Record<string, readonly [number, number]>> = {
        ArrowDown: [0, 40],
        ArrowUp: [0, -40],
        ArrowRight: [40, 0],
        ArrowLeft: [-40, 0],
        PageDown: [0, page],
        PageUp: [0, -page],
        ' ': [0, init.shiftKey ? -page : page],
        Home: [0, -document.documentElement.scrollHeight],
        End: [0, document.documentElement.scrollHeight],
      };
      const move = moves[key.key];
      if (move !== undefined) {
        window.scrollBy({ left: move[0], top: move[1], behavior: 'instant' });
      }
    }
  }
  fire(document.activeElement ?? target, new KeyboardEvent('keyup', init));
  return { done: true, label: label(target) };
}
