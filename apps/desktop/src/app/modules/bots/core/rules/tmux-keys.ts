import {
  tmuxInputPartsMax,
  tmuxPasteMax,
  tmuxSteerable,
  tmuxTextMax,
  type ActivityItem,
  type TmuxInputPart,
} from '@fauve/shared';

export type KeyPress = {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
};

const named: Readonly<Record<string, string>> = {
  Enter: 'Enter',
  Escape: 'Escape',
  Tab: 'Tab',
  Backspace: 'BSpace',
  Delete: 'DC',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PPage',
  PageDown: 'NPage',
};

export function releasesFocus(press: KeyPress): boolean {
  return press.key === 'Escape' && press.shiftKey && !press.ctrlKey && !press.altKey;
}

export function tmuxKeyOf(press: KeyPress): TmuxInputPart | null {
  if (press.metaKey || releasesFocus(press)) {
    return null;
  }
  if (press.ctrlKey && !press.altKey) {
    return /^[a-zA-Z]$/.test(press.key)
      ? { type: 'key', key: `C-${press.key.toLowerCase()}` }
      : null;
  }
  if (press.key === 'Tab') {
    return { type: 'key', key: press.shiftKey ? 'BTab' : 'Tab' };
  }
  if (press.key === 'Enter' && (press.shiftKey || press.altKey)) {
    return { type: 'key', key: 'M-Enter' };
  }
  if (press.altKey) {
    return null;
  }
  const key = named[press.key];
  return key === undefined ? null : { type: 'key', key };
}

export function typedParts(text: string): TmuxInputPart[] {
  const parts: TmuxInputPart[] = [];
  text.split(/\r\n|\r|\n/).forEach((line, index) => {
    if (index > 0) {
      parts.push({ type: 'key', key: 'Enter' });
    }
    // eslint-disable-next-line no-control-regex -- strips ASCII control characters before tmux key dispatch
    const clean = line.replace(/[\u0000-\u001f\u007f]/g, '');
    for (let start = 0; start < clean.length; start += tmuxTextMax) {
      parts.push({ type: 'text', text: clean.slice(start, start + tmuxTextMax) });
    }
  });
  return parts;
}

export function pastedParts(text: string): TmuxInputPart[] {
  // eslint-disable-next-line no-control-regex -- strips control bytes other than tab/newline from pasted tmux text
  const clean = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  const parts: TmuxInputPart[] = [];
  for (let start = 0; start < clean.length; start += tmuxPasteMax) {
    parts.push({ type: 'paste', text: clean.slice(start, start + tmuxPasteMax) });
  }
  return parts;
}

export function batchParts(parts: readonly TmuxInputPart[]): TmuxInputPart[][] {
  const merged: TmuxInputPart[] = [];
  for (const part of parts) {
    const last = merged.at(-1);
    if (
      part.type === 'text' &&
      last?.type === 'text' &&
      last.text.length + part.text.length <= tmuxTextMax
    ) {
      merged[merged.length - 1] = { type: 'text', text: last.text + part.text };
    } else {
      merged.push(part);
    }
  }
  const batches: TmuxInputPart[][] = [];
  for (let start = 0; start < merged.length; start += tmuxInputPartsMax) {
    batches.push(merged.slice(start, start + tmuxInputPartsMax));
  }
  return batches;
}

export function canSteer(item: ActivityItem | null): boolean {
  return item !== null && item.kind === 'tmux' && !item.tmux?.turnId && tmuxSteerable(item.state);
}
