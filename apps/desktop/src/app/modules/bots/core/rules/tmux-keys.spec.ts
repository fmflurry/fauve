import type { ActivityItem, TmuxInputPart } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  batchParts,
  canSteer,
  pastedParts,
  releasesFocus,
  tmuxKeyOf,
  typedParts,
} from '@/modules/bots/core/rules/tmux-keys';

const press = (
  key: string,
  mods: Partial<Record<'ctrl' | 'shift' | 'alt' | 'meta', boolean>> = {},
) => ({
  key,
  ctrlKey: mods.ctrl ?? false,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
  metaKey: mods.meta ?? false,
});

describe('keys of a press', () => {
  it('sends Enter, Esc, the arrows, Tab, and Shift+Tab', () => {
    expect(tmuxKeyOf(press('Enter'))).toEqual({ type: 'key', key: 'Enter' });
    expect(tmuxKeyOf(press('Escape'))).toEqual({ type: 'key', key: 'Escape' });
    expect(tmuxKeyOf(press('ArrowUp'))).toEqual({ type: 'key', key: 'Up' });
    expect(tmuxKeyOf(press('ArrowDown'))).toEqual({ type: 'key', key: 'Down' });
    expect(tmuxKeyOf(press('ArrowLeft'))).toEqual({ type: 'key', key: 'Left' });
    expect(tmuxKeyOf(press('ArrowRight'))).toEqual({ type: 'key', key: 'Right' });
    expect(tmuxKeyOf(press('Tab'))).toEqual({ type: 'key', key: 'Tab' });
    expect(tmuxKeyOf(press('Tab', { shift: true }))).toEqual({ type: 'key', key: 'BTab' });
    expect(tmuxKeyOf(press('Backspace'))).toEqual({ type: 'key', key: 'BSpace' });
  });

  it('sends Ctrl+C and other Ctrl letters, and Alt+Enter as a new line', () => {
    expect(tmuxKeyOf(press('c', { ctrl: true }))).toEqual({ type: 'key', key: 'C-c' });
    expect(tmuxKeyOf(press('D', { ctrl: true, shift: true }))).toEqual({ type: 'key', key: 'C-d' });
    expect(tmuxKeyOf(press('Enter', { alt: true }))).toEqual({ type: 'key', key: 'M-Enter' });
    expect(tmuxKeyOf(press('Enter', { shift: true }))).toEqual({ type: 'key', key: 'M-Enter' });
  });

  it('leaves characters to the input event, and Cmd shortcuts to the browser', () => {
    expect(tmuxKeyOf(press('a'))).toBeNull();
    expect(tmuxKeyOf(press('é'))).toBeNull();
    expect(tmuxKeyOf(press('Dead'))).toBeNull();
    expect(tmuxKeyOf(press('v', { meta: true }))).toBeNull();
    expect(tmuxKeyOf(press('c', { meta: true }))).toBeNull();
    expect(tmuxKeyOf(press('1', { ctrl: true }))).toBeNull();
    expect(tmuxKeyOf(press('F5'))).toBeNull();
  });

  it('keeps Shift+Esc to give the keyboard back', () => {
    expect(releasesFocus(press('Escape', { shift: true }))).toBe(true);
    expect(releasesFocus(press('Escape'))).toBe(false);
    expect(tmuxKeyOf(press('Escape', { shift: true }))).toBeNull();
  });
});

describe('what was typed and pasted', () => {
  it('types lines as text and new lines as Enter, without control characters', () => {
    expect(typedParts('ls')).toEqual([{ type: 'text', text: 'ls' }]);
    expect(typedParts('a\nb')).toEqual([
      { type: 'text', text: 'a' },
      { type: 'key', key: 'Enter' },
      { type: 'text', text: 'b' },
    ]);
    expect(typedParts('x\u001b[2J')).toEqual([{ type: 'text', text: 'x[2J' }]);
    expect(typedParts('')).toEqual([]);
  });

  it('pastes as one block, keeping tabs and new lines', () => {
    expect(pastedParts('one\n\ttwo\u0007')).toEqual([{ type: 'paste', text: 'one\n\ttwo' }]);
    expect(pastedParts('')).toEqual([]);
    expect(pastedParts('x'.repeat(20_001))).toHaveLength(2);
  });

  it('joins text typed in a row, keeps the order, and caps a request', () => {
    const parts: TmuxInputPart[] = [
      { type: 'text', text: 'h' },
      { type: 'text', text: 'i' },
      { type: 'key', key: 'Enter' },
      { type: 'text', text: '!' },
    ];
    expect(batchParts(parts)).toEqual([
      [
        { type: 'text', text: 'hi' },
        { type: 'key', key: 'Enter' },
        { type: 'text', text: '!' },
      ],
    ]);
    const many = Array.from({ length: 70 }, (): TmuxInputPart => ({ type: 'key', key: 'Up' }));
    expect(batchParts(many).map((batch) => batch.length)).toEqual([64, 6]);
  });
});

describe('which sessions can be steered', () => {
  const session = (
    state: ActivityItem['state'],
    kind: ActivityItem['kind'] = 'tmux',
  ): ActivityItem => ({
    id: 'tmux:$1@1',
    kind,
    botId: 'a',
    label: 'build',
    state,
    startedAt: '2026-12-09T10:00:00.000Z',
    endedAt: state === 'ended' ? '2026-12-09T10:01:00.000Z' : null,
    lastOutputAt: null,
    exitCode: null,
    lastLine: null,
  });

  it('steers a running or idle tmux session only', () => {
    expect(canSteer(session('running'))).toBe(true);
    expect(canSteer(session('idle'))).toBe(true);
    expect(canSteer(session('ended'))).toBe(false);
    expect(canSteer(session('detected'))).toBe(false);
    expect(canSteer(session('running', 'job'))).toBe(false);
    expect(canSteer(null)).toBe(false);
  });
});
