import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Injector,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { copyText, pasteText } from '@/context-menu/clipboard';
import { ContextMenu, type ContextMenuItem } from '@/context-menu/context-menu';
import { type FieldCommand, fieldCommands } from '@/context-menu/field-commands';
import {
  draftLength,
  overWholeChips,
  selectedDraftLength,
  withoutHolders,
} from '@/modules/bots/public-api';

type OpenMenu = {
  readonly x: number;
  readonly y: number;
  readonly items: readonly ContextMenuItem[];
};

type TextField = HTMLInputElement | HTMLTextAreaElement;

const fieldLabels: Readonly<Record<FieldCommand, string>> = {
  get cut() {
    return translate('Cut');
  },
  get copy() {
    return translate('Copy');
  },
  get paste() {
    return translate('Paste');
  },
  get selectAll() {
    return translate('Select all');
  },
};

@Component({
  selector: 'fauve-context-menu',
  templateUrl: './context-menu-host.component.html',
  styleUrl: './context-menu-host.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContextMenuHost {
  protected readonly tr = translate;

  private readonly menu = inject(ContextMenu);
  private readonly injector = inject(Injector);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private returnFocus: HTMLElement | null = null;
  private savedRange: Range | null = null;

  readonly open = signal<OpenMenu | null>(null);

  @HostListener('document:contextmenu', ['$event'])
  onContextMenu(event: MouseEvent): void {
    event.preventDefault();
    if (this.insidePanel(event.target)) {
      return;
    }
    this.savedRange = currentRange();
    const items = [...this.menu.take(event), ...editItems(event.target, this.savedRange)];
    if (items.length === 0) {
      this.open.set(null);
      return;
    }
    this.returnFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.open.set({ ...anchor(event), items });
    afterNextRender(
      {
        earlyRead: () => this.panel()?.nativeElement.getBoundingClientRect() ?? null,
        write: (box) => this.fitAndFocus(box),
      },
      { injector: this.injector },
    );
  }

  @HostListener('document:pointerdown', ['$event'])
  onPointerDown(event: PointerEvent): void {
    if (!this.insidePanel(event.target)) {
      this.open.set(null);
    }
  }

  @HostListener('window:blur')
  @HostListener('window:resize')
  @HostListener('document:wheel')
  dismiss(): void {
    if (this.open() === null) {
      return;
    }
    if (this.insidePanel(document.activeElement)) {
      this.closeAndRestoreFocus();
      return;
    }
    this.open.set(null);
    this.returnFocus = null;
  }

  onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      this.closeAndRestoreFocus();
      return;
    }
    const buttons = Array.from(this.panel()?.nativeElement.querySelectorAll('button') ?? []);
    const current = buttons.findIndex((button) => button === document.activeElement);
    const next = nextIndex(event.key, current, buttons.length);
    if (next === null) {
      return;
    }
    event.preventDefault();
    buttons[next]?.focus();
  }

  choose(item: ContextMenuItem): void {
    this.closeAndRestoreFocus();
    void Promise.resolve()
      .then(() => item.run())
      .catch(() => undefined);
  }

  private fitAndFocus(box: DOMRect | null): void {
    const state = this.open();
    const panel = this.panel()?.nativeElement;
    if (state === null || panel === undefined || box === null) {
      return;
    }
    this.open.set({
      ...state,
      x: Math.max(0, Math.min(state.x, window.innerWidth - box.width)),
      y: Math.max(0, Math.min(state.y, window.innerHeight - box.height)),
    });
    panel.querySelector('button')?.focus();
  }

  private closeAndRestoreFocus(): void {
    this.open.set(null);
    this.returnFocus?.focus();
    this.returnFocus = null;
  }

  private insidePanel(target: EventTarget | null): boolean {
    const panel = this.panel()?.nativeElement;
    return panel !== undefined && target instanceof Node && panel.contains(target);
  }
}

function nextIndex(key: string, current: number, count: number): number | null {
  if (count === 0) {
    return null;
  }
  switch (key) {
    case 'ArrowDown':
      return (current + 1) % count;
    case 'ArrowUp':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

function anchor(event: MouseEvent): { readonly x: number; readonly y: number } {
  const fromKeyboard =
    typeof PointerEvent !== 'undefined' &&
    event instanceof PointerEvent &&
    event.pointerType === '';
  if (!fromKeyboard && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
    return { x: event.clientX, y: event.clientY };
  }
  const box = event.target instanceof Element ? event.target.getBoundingClientRect() : null;
  return { x: box?.left ?? 0, y: box?.bottom ?? 0 };
}

function currentRange(): Range | null {
  const selection = typeof window === 'undefined' ? null : window.getSelection();
  return selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
}

function editItems(
  target: EventTarget | null,
  savedRange: Range | null,
): readonly ContextMenuItem[] {
  if (isTextField(target)) {
    return fieldItems(target);
  }
  const editable = editableHost(target);
  if (editable !== null) {
    return editableItems(editable, savedRange);
  }
  const selected = window.getSelection()?.toString() ?? '';
  return selected.length > 0 ? [{ label: translate('Copy'), run: () => copyText(selected) }] : [];
}

function editableHost(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>('[contenteditable="true"]') : null;
}

function editableItems(field: HTMLElement, savedRange: Range | null): readonly ContextMenuItem[] {
  const range = inField(field, savedRange) ? savedRange : null;
  const readable =
    savedRange !== null &&
    (field.contains(savedRange.startContainer) || field.contains(savedRange.endContainer))
      ? savedRange
      : null;
  const selected = withoutHolders(range?.toString() ?? '');
  const copyable = withoutHolders(readable?.toString() ?? '');
  const commands = fieldCommands({
    readOnly: false,
    secret: false,
    hasSelection: copyable.length > 0,
    canCut: range !== null,
    hasValue: (field.textContent ?? '').length > 0,
  });
  return commands.map((command) => ({
    label: fieldLabels[command],
    run: () => runEditableCommand(command, field, range, command === 'copy' ? copyable : selected),
  }));
}

async function runEditableCommand(
  command: FieldCommand,
  field: HTMLElement,
  range: Range | null,
  selected: string,
): Promise<void> {
  switch (command) {
    case 'cut':
      if (range !== null && overWholeChips(field, range)) {
        await copyText(withoutHolders(range.toString()));
      } else {
        await copyText(selected);
      }
      removeEditableSelection(field, range);
      return;
    case 'copy':
      await copyText(selected);
      return;
    case 'paste':
      field.focus();
      restoreRange(field, range);
      insertPlainText(field, await pasteText());
      return;
    case 'selectAll': {
      field.focus();
      const all = document.createRange();
      all.selectNodeContents(field);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(all);
      return;
    }
    default: {
      const unreachable: never = command;
      return unreachable;
    }
  }
}

function removeEditableSelection(field: HTMLElement, range: Range | null): void {
  field.focus();
  const target = restoreRange(field, range);
  if (target === null) {
    return;
  }
  target.deleteContents();
  target.collapse(true);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function inField(field: HTMLElement, range: Range | null): range is Range {
  return (
    range !== null && field.contains(range.startContainer) && field.contains(range.endContainer)
  );
}

function restoreRange(field: HTMLElement, range: Range | null): Range | null {
  const selection = window.getSelection();
  if (selection === null || !inField(field, range)) {
    return null;
  }
  selection.removeAllRanges();
  selection.addRange(range);
  return range;
}

function rangeOfSelection(field: HTMLElement): Range | null {
  const selection = window.getSelection();
  const range = selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  return inField(field, range) ? range : null;
}

function insertPlainText(field: HTMLElement, text: string): void {
  if (text.length === 0) {
    return;
  }
  const cap = Number(field.dataset['maxLength'] ?? Number.NaN);
  const target = rangeOfSelection(field);
  const selected = target === null ? 0 : selectedDraftLength(field);
  const room = Number.isNaN(cap) ? text.length : Math.max(0, cap - draftLength(field) + selected);
  const insert = text.slice(0, room);
  if (insert.length === 0) {
    return;
  }
  const selection = window.getSelection();
  if (target === null) {
    field.append(document.createTextNode(insert));
  } else {
    target.deleteContents();
    const node = document.createTextNode(insert);
    target.insertNode(node);
    target.setStart(node, insert.length);
    target.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(target);
  }
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function isTextField(target: EventTarget | null): target is TextField {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && target.selectionStart !== null)
  );
}

function fieldItems(field: TextField): readonly ContextMenuItem[] {
  const start = field.selectionStart ?? 0;
  const end = field.selectionEnd ?? start;
  const commands = fieldCommands({
    readOnly: field.readOnly || field.disabled,
    secret: field instanceof HTMLInputElement && field.type === 'password',
    hasSelection: end > start,
    canCut: end > start,
    hasValue: field.value.length > 0,
  });
  return commands.map((command) => ({
    label: fieldLabels[command],
    run: () => runFieldCommand(command, field, start, end),
  }));
}

async function runFieldCommand(
  command: FieldCommand,
  field: TextField,
  start: number,
  end: number,
): Promise<void> {
  switch (command) {
    case 'cut':
      await copyText(field.value.slice(start, end));
      replaceRange(field, '', start, end);
      return;
    case 'copy':
      await copyText(field.value.slice(start, end));
      return;
    case 'paste':
      replaceRange(field, fitMaxLength(field, await pasteText(), start, end), start, end);
      return;
    case 'selectAll':
      field.focus();
      field.select();
      return;
    default: {
      const unreachable: never = command;
      return unreachable;
    }
  }
}

function fitMaxLength(field: TextField, text: string, start: number, end: number): string {
  if (field.maxLength < 0) {
    return text;
  }
  const room = field.maxLength - (field.value.length - (end - start));
  return text.slice(0, Math.max(0, room));
}

function replaceRange(field: TextField, text: string, start: number, end: number): void {
  field.focus();
  field.setRangeText(text, start, end, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
}
