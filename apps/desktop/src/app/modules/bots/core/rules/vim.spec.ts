import { describe, expect, it } from 'vitest';
import {
  vimKey,
  vimStart,
  type VimEffect,
  type VimFind,
  type VimMode,
  type VimRegister,
  type VimState,
} from './vim';
import { transformCharacter } from './vim-edits';

type Run = {
  readonly text: string;
  readonly mode: VimMode;
  readonly pending: string;
  readonly register: VimRegister | null;
  readonly history: readonly ('undo' | 'redo')[];
  readonly passed: readonly string[];
  readonly selected: string | null;
};

function keysOf(keys: string): { key: string; ctrl: boolean }[] {
  return (keys.match(/<[^>]+>|./gu) ?? []).map((token) => {
    if (token === '<Esc>') {
      return { key: 'Escape', ctrl: false };
    }
    if (token === '<BS>') {
      return { key: 'Backspace', ctrl: false };
    }
    if (token === '<Del>') {
      return { key: 'Delete', ctrl: false };
    }
    if (token === '<Tab>') {
      return { key: 'Tab', ctrl: false };
    }
    const ctrl = /^<C-(.)>$/u.exec(token);
    if (ctrl !== null) {
      return { key: ctrl[1] as string, ctrl: true };
    }
    const named = /^<(\w+)>$/u.exec(token);
    return { key: named === null ? token : (named[1] as string), ctrl: false };
  });
}

function run(marked: string, keys: string, mode: VimMode = 'normal'): Run {
  let text = marked.replace('|', '');
  let caret = marked.indexOf('|');
  let state: VimState = { mode, pending: '', anchor: 0 };
  let selected: string | null = null;
  let lastFind: VimFind | null = null;
  let register: VimRegister | null = null;
  const history: ('undo' | 'redo')[] = [];
  const passed: string[] = [];
  for (const key of keysOf(keys)) {
    const effect: VimEffect | null = vimKey(state, { text, caret }, key, register, lastFind);
    if (effect === null) {
      passed.push(key.key);
      if (state.mode === 'insert' && key.key.length === 1 && !key.ctrl) {
        text = text.slice(0, caret) + key.key + text.slice(caret);
        caret += 1;
      }
      continue;
    }
    if (effect.yank !== null) {
      register = {
        text: text.slice(effect.yank.start, effect.yank.end),
        linewise: effect.yank.linewise,
      };
    }
    for (const { start, end, insert } of [...effect.changes].reverse()) {
      text = text.slice(0, start) + insert + text.slice(end);
    }
    const transform = effect.transform;
    if (transform !== null) {
      const run = text
        .slice(transform.start, transform.end)
        .split('')
        .map((char) => transformCharacter(transform, char))
        .join('');
      text = text.slice(0, transform.start) + run + text.slice(transform.end);
    }
    if (effect.find !== null) {
      lastFind = effect.find;
    }
    if (effect.history !== null) {
      history.push(effect.history);
    }
    caret = effect.caret;
    state = effect.state;
    selected =
      effect.selection === null ? null : text.slice(effect.selection.start, effect.selection.end);
  }
  return {
    text: `${text.slice(0, caret)}|${text.slice(caret)}`,
    mode: state.mode,
    pending: state.pending,
    register,
    history,
    passed,
    selected,
  };
}

describe('vim keys', () => {
  it('starts in insert mode, so a field with vim keys on still types at once', () => {
    expect(vimStart).toEqual({ mode: 'insert', pending: '', anchor: 0 });
    const after = run('|', 'hi', 'insert');
    expect(after.text).toBe('hi|');
    expect(after.passed).toEqual(['h', 'i']);
  });

  it('leaves insert mode on Escape or Ctrl+[ and steps back onto the last character typed', () => {
    expect(run('hello|', '<Esc>', 'insert')).toMatchObject({ text: 'hell|o', mode: 'normal' });
    expect(run('hello|', '<C-[>', 'insert')).toMatchObject({ text: 'hell|o', mode: 'normal' });
    expect(run('ab\n|cd', '<Esc>', 'insert').text).toBe('ab\n|cd');
  });

  it('lets Escape through in normal mode when nothing waits, so it can still cancel a reply', () => {
    expect(run('a|b', '<Esc>').passed).toEqual(['Escape']);
    const cleared = run('a|b', '2d<Esc>');
    expect(cleared.passed).toEqual([]);
    expect(cleared.pending).toBe('');
  });

  it('moves by character within the line, never past its last character', () => {
    expect(run('ab|c', 'l').text).toBe('ab|c');
    expect(run('a|bc', 'h').text).toBe('|abc');
    expect(run('|abc', 'h').text).toBe('|abc');
    expect(run('ab\n|cd', 'h').text).toBe('ab\n|cd');
    expect(run('|abcdef', '3l').text).toBe('abc|def');
    expect(run('abc|def', '<BS>').text).toBe('ab|cdef');
    expect(run('|abc', ' ').text).toBe('a|bc');
  });

  it('moves to the start, the first word and the end of a line', () => {
    expect(run('  ab c|d', '0').text).toBe('|  ab cd');
    expect(run('  ab c|d', '^').text).toBe('  |ab cd');
    expect(run('|ab cd\nef', '$').text).toBe('ab c|d\nef');
    expect(run('|ab\ncd\nef', '2$').text).toBe('ab\nc|d\nef');
  });

  it('moves by word forward, to a word end, and back', () => {
    expect(run('|foo bar.baz', 'w').text).toBe('foo |bar.baz');
    expect(run('|foo bar.baz', '2w').text).toBe('foo bar|.baz');
    expect(run('|foo bar', 'e').text).toBe('fo|o bar');
    expect(run('fo|o bar', 'e').text).toBe('foo ba|r');
    expect(run('foo ba|r', 'b').text).toBe('foo |bar');
    expect(run('foo |bar', 'b').text).toBe('|foo bar');
    expect(run('foo\n|bar', 'b').text).toBe('|foo\nbar');
    expect(run('foo ba|r', 'w').text).toBe('foo ba|r');
  });

  it('treats a golem card as a word of its own', () => {
    expect(run('|hi \u0000 there', 'w').text).toBe('hi |\u0000 there');
    expect(run('|hi \u0000there', '2w').text).toBe('hi \u0000|there');
  });

  it('moves up and down a line, keeping the column where the line is long enough', () => {
    expect(run('ab|cd\nef\nghij', 'j').text).toBe('abcd\ne|f\nghij');
    expect(run('ab|cd\nef\nghij', '2j').text).toBe('abcd\nef\ngh|ij');
    expect(run('abcd\nef\ngh|ij', 'k').text).toBe('abcd\ne|f\nghij');
    expect(run('|ab', 'j').text).toBe('|ab');
    expect(run('ab\n\nc|d', 'k').text).toBe('ab\n|\ncd');
  });

  it('goes to the first line, the last line, or a numbered one', () => {
    expect(run('ab\n  cd\ne|f', 'gg').text).toBe('|ab\n  cd\nef');
    expect(run('a|b\n  cd\nef', 'G').text).toBe('ab\n  cd\n|ef');
    expect(run('a|b\n  cd\nef', '2G').text).toBe('ab\n  |cd\nef');
    expect(run('ab\n  cd\ne|f', '2gg').text).toBe('ab\n  |cd\nef');
  });

  it('enters insert mode before, after, at the line start and at the line end', () => {
    expect(run('a|bc', 'i')).toMatchObject({ text: 'a|bc', mode: 'insert' });
    expect(run('a|bc', 'a')).toMatchObject({ text: 'ab|c', mode: 'insert' });
    expect(run('ab|c', 'a').text).toBe('abc|');
    expect(run('  ab|c', 'I').text).toBe('  |abc');
    expect(run('a|bc\nd', 'A').text).toBe('abc|\nd');
    expect(run('|', 'a').text).toBe('|');
  });

  it('opens a line below or above and types there', () => {
    expect(run('a|b\ncd', 'ox<Esc>')).toMatchObject({ text: 'ab\n|x\ncd', mode: 'normal' });
    expect(run('ab\nc|d', 'Ox')).toMatchObject({ text: 'ab\nx|\ncd', mode: 'insert' });
  });

  it('deletes characters under and before the caret, within the line', () => {
    expect(run('a|bc', 'x')).toMatchObject({ text: 'a|c', register: { text: 'b' } });
    expect(run('ab|c', 'x').text).toBe('a|b');
    expect(run('a|bcdef', '3x').text).toBe('a|ef');
    expect(run('a|bc\nd', '9x').text).toBe('|a\nd');
    expect(run('ab|c', 'X').text).toBe('a|c');
    expect(run('ab\n|\ncd', 'x').text).toBe('ab\n|\ncd');
    expect(run('a|bc', '<Del>').text).toBe('a|c');
  });

  it('deletes with a motion, to the line end, and whole lines', () => {
    expect(run('|foo bar baz', 'dw').text).toBe('|bar baz');
    expect(run('|foo bar baz', 'd2w').text).toBe('|baz');
    expect(run('|foo bar baz', '2dw').text).toBe('|baz');
    expect(run('foo |bar', 'dw').text).toBe('foo| ');
    expect(run('foo |bar\nbaz', 'dw').text).toBe('foo| \nbaz');
    expect(run('|foo bar', 'de').text).toBe('| bar');
    expect(run('foo b|ar', 'db').text).toBe('foo |ar');
    expect(run('fo|o bar\nx', 'd$').text).toBe('f|o\nx');
    expect(run('fo|o bar\nx', 'D').text).toBe('f|o\nx');
    expect(run('foo b|ar', 'd0').text).toBe('|ar');
  });

  it('deletes lines and keeps them for a later paste', () => {
    expect(run('ab\nc|d\nef', 'dd')).toMatchObject({
      text: 'ab\n|ef',
      register: { text: 'cd', linewise: true },
    });
    expect(run('ab\ncd\ne|f', 'dd').text).toBe('ab\n|cd');
    expect(run('a|b\ncd\nef', '2dd').text).toBe('|ef');
    expect(run('a|b\ncd\nef', 'dj').text).toBe('|ef');
    expect(run('ab\ncd\ne|f', 'dk').text).toBe('|ab');
    expect(run('ab\nc|d\nef', 'dG').text).toBe('|ab');
    expect(run('only|', 'dd').text).toBe('|');
    expect(run('ab\nc|d', 'dj').text).toBe('ab\nc|d');
    expect(run('a|b\ncd', 'dk').text).toBe('a|b\ncd');
  });

  it('changes with a motion, a line, or to the line end, and then types', () => {
    expect(run('|foo bar', 'cwhi<Esc>').text).toBe('h|i bar');
    expect(run('|foo bar', 'cw')).toMatchObject({ text: '| bar', mode: 'insert' });
    expect(run('fo|o bar', 'cw').text).toBe('fo| bar');
    expect(run('|a b', 'cw').text).toBe('| b');
    expect(run('|a b c', 'c2w').text).toBe('| c');
    expect(run('ab\n  c|d\nef', 'ccx').text).toBe('ab\nx|\nef');
    expect(run('ab\nc|d\nef', 'S').text).toBe('ab\n|\nef');
    expect(run('fo|o bar', 'C')).toMatchObject({ text: 'fo|', mode: 'insert' });
    expect(run('f|oo', 's')).toMatchObject({ text: 'f|o', mode: 'insert' });
    expect(run('a|bc', 'c$').text).toBe('a|');
  });

  it('yanks without changing the draft, then pastes after or before the caret', () => {
    expect(run('|foo bar', 'yw')).toMatchObject({ text: '|foo bar', register: { text: 'foo ' } });
    expect(run('|foo bar', 'ywP').text).toBe('foo| foo bar');
    expect(run('|foo bar', 'yep').text).toBe('ffo|ooo bar');
    expect(run('|ab', 'xp').text).toBe('b|a');
    expect(run('|ab', 'x3p').text).toBe('baa|a');
    expect(run('|', 'p').text).toBe('|');
  });

  it('pastes whole lines below or above the line', () => {
    expect(run('a|b\ncd', 'yyp').text).toBe('ab\n|ab\ncd');
    expect(run('ab\nc|d', 'yyP').text).toBe('ab\n|cd\ncd');
    expect(run('ab\nc|d', 'Yp').text).toBe('ab\ncd\n|cd');
    expect(run('a|b\ncd', 'ddp').text).toBe('cd\n|ab');
    expect(run('a|b', 'yy2p').text).toBe('ab\n|ab\nab');
  });

  it('asks the field to undo and redo', () => {
    const after = run('a|b', 'u<C-r>');
    expect(after.history).toEqual(['undo', 'redo']);
    expect(after.text).toBe('a|b');
  });

  it('swallows any other letter in normal mode, and leaves keys like Tab to the field', () => {
    const after = run('a|b', 'zQ!<Tab><C-a>');
    expect(after.text).toBe('a|b');
    expect(after.passed).toEqual(['Tab', 'a']);
    expect(run('a|b', 'dz').pending).toBe('');
  });

  it('waits on a count, an operator, and g, and a count starting with 0 is the 0 motion', () => {
    expect(run('a|b', '1').pending).toBe('1');
    expect(run('a|b', '1d').pending).toBe('1d');
    expect(run('a|b', '1d2').pending).toBe('1d2');
    expect(run('a|b', 'g').pending).toBe('g');
    expect(run('a|b', '10').pending).toBe('10');
    expect(run('a|b', '0').text).toBe('|ab');
    expect(run('|ab', '99999999x').text).toBe('|');
    const pasted = run('|abcd', 'yy99999999p').text;
    expect(pasted.length).toBeLessThan(9000);
    expect(run('a|b\n  cd\nef', '2<Shift>G').text).toBe('ab\n  |cd\nef');
  });

  describe('visual mode', () => {
    it('starts on v with the character under the caret, and grows with motions', () => {
      expect(run('a|bcd', 'v')).toMatchObject({ mode: 'visual', selected: 'b' });
      expect(run('a|bcd', 'vl').selected).toBe('bc');
      expect(run('a|bcd', 'v2l')).toMatchObject({ text: 'abc|d', selected: 'bcd' });
      expect(run('ab|cd', 'vh').selected).toBe('bc');
      expect(run('|foo bar', 've').selected).toBe('foo');
      expect(run('|foo bar', 'v$').selected).toBe('foo bar');
      expect(run('ab\n|cd', 'vgg').selected).toBe('ab\nc');
      expect(run('a|bcd', 'v<ArrowRight>').selected).toBe('bc');
      expect(run('ab|cd', 'v<End>').selected).toBe('cd');
      expect(run('ab|cd', 'v<Home>').selected).toBe('abc');
    });

    it('selects whole lines on V, and switches between the two', () => {
      expect(run('ab\nc|d\nef', 'V')).toMatchObject({ mode: 'visual-line', selected: 'cd' });
      expect(run('ab\nc|d\nef', 'Vj').selected).toBe('cd\nef');
      expect(run('a|b\ncd', 'vV')).toMatchObject({ mode: 'visual-line', selected: 'ab' });
      expect(run('a|b\ncd', 'Vv')).toMatchObject({ mode: 'visual', selected: 'b' });
    });

    it('leaves on Escape, Ctrl+[, or the same key again, with the caret where it went', () => {
      expect(run('a|bcd', 'vl<Esc>')).toMatchObject({
        text: 'ab|cd',
        mode: 'normal',
        selected: null,
      });
      expect(run('a|bcd', 'vl<C-[>').mode).toBe('normal');
      expect(run('a|bcd', 'vv').mode).toBe('normal');
      expect(run('a|bcd', 'VV').mode).toBe('normal');
    });

    it('swaps its ends on o', () => {
      expect(run('a|bcd', 'vllo')).toMatchObject({ text: 'a|bcd', selected: 'bcd' });
      expect(run('a|bcd', 'vlloh').selected).toBe('abcd');
    });

    it('deletes, changes, and yanks the selection, then leaves visual mode', () => {
      expect(run('a|bcd', 'vld')).toMatchObject({
        text: 'a|d',
        mode: 'normal',
        register: { text: 'bc', linewise: false },
      });
      expect(run('a|bcd', 'vlx').text).toBe('a|d');
      expect(run('|foo bar', 'vecno<Esc>')).toMatchObject({ text: 'n|o bar', mode: 'normal' });
      expect(run('a|bcd', 'vly')).toMatchObject({
        text: 'a|bcd',
        mode: 'normal',
        register: { text: 'bc' },
      });
      expect(run('abc|d', 'vhhy').text).toBe('a|bcd');
    });

    it('deletes, changes, and yanks whole lines from V or with a capital', () => {
      expect(run('ab\nc|d\nef', 'Vd')).toMatchObject({
        text: 'ab\n|ef',
        register: { text: 'cd', linewise: true },
      });
      expect(run('ab\nc|d\nef', 'vD').text).toBe('ab\n|ef');
      expect(run('ab\nc|d\nef', 'Vjd').text).toBe('|ab');
      expect(run('ab\nc|d\nef', 'Vcx').text).toBe('ab\nx|\nef');
      expect(run('ab\nc|d', 'VyP').text).toBe('ab\n|cd\ncd');
    });

    it('puts the register in place of the selection', () => {
      expect(run('|foo bar', 'yewvep').text).toBe('foo fo|o');
      expect(run('|foo bar', 'yew$vbp')).toMatchObject({
        text: 'foo fo|o',
        register: { text: 'bar' },
      });
      expect(run('|foo bar', 'yew$vbP').register?.text).toBe('foo');
      expect(run('a|b\ncd', 'yyjVp').text).toBe('ab\n|ab');
      expect(run('a|b\nxyz', 'yyjvp').text).toBe('ab\nx\n|ab\nz');
    });

    it('takes no typed letter, and passes Tab and Enter to the field', () => {
      const after = run('a|bcd', 'vqz!');
      expect(after).toMatchObject({ text: 'a|bcd', mode: 'visual', selected: 'b', history: [] });
      expect(run('a|bcd', 'v<Tab>').passed).toEqual(['Tab']);
      expect(run('a|bcd', 'v<Enter>').passed).toEqual(['Enter']);
      expect(run('a|bcd', 'v<PageDown>')).toMatchObject({ passed: [], selected: 'b' });
    });

    it('takes a count and g before a motion', () => {
      expect(run('|a b c d', 'v2w').selected).toBe('a b c');
      expect(run('ab\ncd\ne|f', 'v2gg').selected).toBe('cd\nef');
      expect(run('a|b\ncd\nef', 'vG').selected).toBe('b\ncd\ne');
    });
  });

  describe('finding a character on the line', () => {
    it('moves onto it with f and F, and beside it with t and T', () => {
      expect(run('|a-b-c', 'f-').text).toBe('a|-b-c');
      expect(run('|a-b-c', '2f-').text).toBe('a-b|-c');
      expect(run('|a-b-c', 't-').text).toBe('|a-b-c');
      expect(run('|ab-c', 't-').text).toBe('a|b-c');
      expect(run('a-b-|c', 'F-').text).toBe('a-b|-c');
      expect(run('a-b-|c', 'T-').text).toBe('a-b-|c');
      expect(run('a-bc|d', 'T-').text).toBe('a-|bcd');
      expect(run('|abc\nx', 'fx').text).toBe('|abc\nx');
    });

    it('repeats the last find with ; and turns it around with ,', () => {
      expect(run('|a-b-c-d', 'f-;').text).toBe('a-b|-c-d');
      expect(run('|a-b-c-d', 'f-;;,').text).toBe('a-b|-c-d');
      expect(run('|xa-b-c', 't-;').text).toBe('xa-|b-c');
      expect(run('|abc', ';').text).toBe('|abc');
    });

    it('takes a find after an operator: f and t forward, F and T back', () => {
      expect(run('|foo(bar)', 'df(')).toMatchObject({ text: '|bar)', register: { text: 'foo(' } });
      expect(run('|foo(bar)', 'dt(').text).toBe('|(bar)');
      expect(run('foo bar|z', 'dFo').text).toBe('fo|z');
      expect(run('|(x)', 'dt(').text).toBe('|(x)');
      expect(run('say what n|ow', 'cTwhi<Esc>').text).toBe('say wh|iow');
      expect(run('say what no|w', 'cTwX').text).toBe('say wX|w');
      expect(run('|a.b.c', 'd2t.').text).toBe('|.c');
    });

    it('waits for the character, and a named key or Escape cancels the find', () => {
      expect(run('|abc', 'f').pending).toBe('f');
      expect(run('|abc', 'd2t').pending).toBe('d2t');
      expect(run('|abc', 'f<Esc>')).toMatchObject({ pending: '', passed: [] });
      expect(run('|abc', 'f<Tab>c').text).toBe('|abc');
      expect(run('a|bc', 'r\u0000').text).toBe('a|bc');
    });
  });

  describe('text objects after an operator', () => {
    it('take the word under the caret, with its space for aw', () => {
      expect(run('foo b|ar baz', 'diw').text).toBe('foo | baz');
      expect(run('foo b|ar baz', 'daw').text).toBe('foo |baz');
      expect(run('foo b|ar', 'daw').text).toBe('fo|o');
      expect(run('foo b|ar baz', 'ciwX<Esc>').text).toBe('foo |X baz');
      expect(run('foo b|ar baz', 'yiw')).toMatchObject({
        text: 'foo |bar baz',
        register: { text: 'bar' },
      });
      expect(run('a  |  b', 'diw').text).toBe('a|b');
      expect(run('x foo.b|ar y', 'diW').text).toBe('x | y');
      expect(run('x foo.b|ar y', 'diw').text).toBe('x foo.| y');
      expect(run('ask |\u0000, ok', 'diw').text).toBe('ask |, ok');
      expect(run('|foo bar baz', '2diw').text).toBe('|bar baz');
      expect(run('|foo bar baz', 'd2aw').text).toBe('|baz');
      expect(run('|foo bar baz', 'v3iw').selected).toBe('foo bar');
      expect(run('  fo|o', 'daw').text).toBe(' | ');
      expect(run('|\u0000.x', 'w').text).toBe('\u0000|.x');
    });

    it('take a quoted string on the line, inside or with its quotes', () => {
      expect(run('say "he|llo" now', 'di"').text).toBe('say "|" now');
      expect(run('say "he|llo" now', 'da"').text).toBe('say |now');
      expect(run('say "h|i"', 'da"').text).toBe('sa|y');
      expect(run('|say "hello" now', 'ci"X').text).toBe('say "X|" now');
      expect(run("it's '|ok'", "di'").text).toBe("it's '|'");
      expect(run('no quote|s', 'di"').text).toBe('no quote|s');
      expect(run('"a" |"b"', 'di"').text).toBe('"a" "|"');
      expect(run('"a|" "b"', 'di"').text).toBe('"|" "b"');
    });

    it('take a bracket pair, nested and across lines', () => {
      expect(run('f(a, (b|), c)', 'di(').text).toBe('f(a, (|), c)');
      expect(run('f(a, (b|), c)', 'd2i(').text).toBe('f(|)');
      expect(run('f(a, (b|), c)', 'da)').text).toBe('f(a, |, c)');
      expect(run('if {\n  x|\n}', 'di{').text).toBe('if {\n|}');
      expect(run('{ x| }', 'di{').text).toBe('{|}');
      expect(run('[1, |2]', 'dib').text).toBe('[1, |2]');
      expect(run('[1, |2]', 'di[').text).toBe('[|]');
      expect(run('<a|b>', 'ci>X').text).toBe('<X|>');
      expect(run('f(|)', 'ci(X').text).toBe('f(X|)');
      expect(run('|(x)', 'di(').text).toBe('(|)');
    });

    it('do nothing for an object it does not know, or with none around the caret', () => {
      expect(run('a b|c', 'diq').text).toBe('a b|c');
      expect(run('a b|c', 'di(').text).toBe('a b|c');
    });
  });

  describe('visual mode with text objects and finds', () => {
    it('selects the word, the quoted string, or the pair with i and a', () => {
      expect(run('foo b|ar baz', 'viw')).toMatchObject({ mode: 'visual', selected: 'bar' });
      expect(run('foo b|ar baz', 'vaw').selected).toBe('bar ');
      expect(run('say "he|llo" now', 'vi"').selected).toBe('hello');
      expect(run('f(a, (b|), c)', 'va(').selected).toBe('(b)');
      expect(run('foo b|ar baz', 'viwd').text).toBe('foo | baz');
      expect(run('foo b|ar baz', 'viwcX<Esc>').text).toBe('foo |X baz');
    });

    it('moves its caret with f t F T ; and ,', () => {
      expect(run('|a-b-c', 'vf-').selected).toBe('a-');
      expect(run('|a-b-c', 'vf-;').selected).toBe('a-b-');
      expect(run('|a-b-c', 'vt-').selected).toBe('a');
      expect(run('a-b-|c', 'vF-').selected).toBe('-c');
      expect(run('|a-b-c', 'vf<Esc>')).toMatchObject({ mode: 'visual', pending: '' });
    });
  });

  describe('more of Vim', () => {
    it('moves by WORDs with W, B and E', () => {
      expect(run('|foo.bar baz', 'W').text).toBe('foo.bar |baz');
      expect(run('|foo.bar baz', 'E').text).toBe('foo.ba|r baz');
      expect(run('foo.bar ba|z', 'B').text).toBe('foo.bar |baz');
      expect(run('foo.bar |baz', 'B').text).toBe('|foo.bar baz');
      expect(run('|foo.bar baz', 'dW').text).toBe('|baz');
      expect(run('|foo.bar baz', 'cWX').text).toBe('X| baz');
    });

    it('replaces characters under the caret with r', () => {
      expect(run('a|bc', 'rx')).toMatchObject({ text: 'a|xc', mode: 'normal' });
      expect(run('|abc', '2rx').text).toBe('x|xc');
      expect(run('a|bc', '5rx').text).toBe('a|bc');
      expect(run('a|bc', 'r<Esc>')).toMatchObject({ text: 'a|bc', pending: '' });
      expect(run('a|bc', 'r ').text).toBe('a| c');
    });
  });

  describe('case changes', () => {
    it('swaps the case under the caret with ~ and moves past it', () => {
      expect(run('|abc', '~')).toMatchObject({ text: 'A|bc', mode: 'normal' });
      expect(run('|aBc', '3~').text).toBe('Ab|C');
      expect(run('ab|c', '~').text).toBe('ab|C');
      expect(run('|\nx', '~').text).toBe('|\nx');
    });

    it('lowers, raises, or swaps the case over a motion or a text object with gu, gU and g~', () => {
      expect(run('|hello world', 'gUiw')).toMatchObject({ text: '|HELLO world', pending: '' });
      expect(run('|hello world', 'gUw').text).toBe('|HELLO world');
      expect(run('|HELLO World', 'gu$').text).toBe('|hello world');
      expect(run('|Hello', 'g~e').text).toBe('|hELLO');
      expect(run('say h|i', 'gUb').text).toBe('say |Hi');
      expect(run('|ab\ncd', 'gUj').text).toBe('|AB\nCD');
      expect(run('|a "x y"', 'gUi"').text).toBe('a "|X Y"');
    });

    it('takes the whole line with guu, gUU, g~~, and a count of lines', () => {
      expect(run('a|b cd\nef', 'gUU').text).toBe('A|B CD\nef');
      expect(run('a|b\ncd\nef', '2gUU').text).toBe('A|B\nCD\nef');
      expect(run('A|B', 'guu').text).toBe('a|b');
      expect(run('a|B', 'g~~').text).toBe('A|b');
      expect(run('a|b', 'gUgU').text).toBe('A|B');
    });

    it('keeps a card and the line breaks, and a letter whose other case is longer', () => {
      expect(run('|a\u0000b', 'gU$').text).toBe('|A\u0000B');
      expect(run('|stra\u00dfe', 'gU$').text).toBe('|STRA\u00dfE');
    });

    it('changes the case of a visual selection with u, U and ~', () => {
      expect(run('|hello world', 'veU')).toMatchObject({ text: '|HELLO world', mode: 'normal' });
      expect(run('|HELLO world', 'veu').text).toBe('|hello world');
      expect(run('|Hello', 'v$~').text).toBe('|hELLO');
      expect(run('ab\nc|d', 'VU').text).toBe('ab\n|CD');
      expect(run('a|b', 'vU').history).toEqual([]);
    });

    it('fills a visual selection with r, keeping the line breaks', () => {
      expect(run('|abc', 'vlrx')).toMatchObject({ text: '|xxc', mode: 'normal' });
      expect(run('|ab\ncd', 'vjr-').text).toBe('|--\n-d');
      expect(run('|abc', 'vr<Esc>')).toMatchObject({ mode: 'visual', pending: '' });
      expect(run('|a\ud83d\ude00b', 'v$rx').text).toBe('|x\ud83d\ude00x');
      expect(run('|abc', 'vr\u200b')).toMatchObject({ text: '|abc', mode: 'visual' });
    });
  });

  describe('joining lines', () => {
    it('joins the next line with one space and no leading spaces, with J', () => {
      expect(run('fo|o\n   bar', 'J')).toMatchObject({ text: 'foo| bar', mode: 'normal' });
      expect(run('a|\nb\nc', '3J').text).toBe('a b| c');
      expect(run('|a\nb', '5J').text).toBe('a| b');
      expect(run('|only', 'J').text).toBe('|only');
    });

    it('adds no space after a space, before a ), or with an empty line', () => {
      expect(run('|a \nb', 'J').text).toBe('a |b');
      expect(run('|f(x\n)', 'J').text).toBe('f(x|)');
      expect(run('|a\n\nb', 'J').text).toBe('|a\nb');
      expect(run('|a\n\nb', '3J').text).toBe('a| b');
      expect(run('|para one\n\npara two', '3J').text).toBe('para one| para two');
      expect(run('|a\n  \nb', '3J').text).toBe('a| b');
      expect(run('|a\n', 'J').text).toBe('|a');
      expect(run('|\nb', 'J').text).toBe('|b');
    });

    it('takes out only the line break with gJ', () => {
      expect(run('|a\n  b', 'gJ').text).toBe('a|  b');
    });

    it('joins a card on the next line without touching it', () => {
      expect(run('|hi\n\u0000 x', 'J').text).toBe('hi| \u0000 x');
    });

    it('joins the selected lines in visual mode', () => {
      expect(run('|a\nb\nc\nd', 'VjjJ')).toMatchObject({ text: 'a b| c\nd', mode: 'normal' });
      expect(run('|a\nb', 'vJ').text).toBe('a| b');
      expect(run('|a\n\nb', 'VjjJ').text).toBe('a| b');
      expect(run('|a\n  b', 'vgJ').text).toBe('a|  b');
    });
  });

  describe('more motions', () => {
    it('jumps to the matching bracket with %, from the first one on the line', () => {
      expect(run('|f(a(b)c)', '%').text).toBe('f(a(b)c|)');
      expect(run('f(a(b)c|)', '%').text).toBe('f|(a(b)c)');
      expect(run('|x [1, {2}]', '%').text).toBe('x [1, {2}|]');
      expect(run('|if {\n}', '%').text).toBe('if {\n|}');
      expect(run('|f(a(b)c)', 'd%').text).toBe('|');
      expect(run('|no brackets', '%').text).toBe('|no brackets');
    });

    it('goes back to the end of the word before with ge and gE', () => {
      expect(run('foo bar ba|z', 'ge').text).toBe('foo ba|r baz');
      expect(run('foo bar ba|z', '2ge').text).toBe('fo|o bar baz');
      expect(run('foo.bar ba|z', 'gE').text).toBe('foo.ba|r baz');
      expect(run('foo b|ar', 'dge').text).toBe('fo|r');
    });
  });
});
