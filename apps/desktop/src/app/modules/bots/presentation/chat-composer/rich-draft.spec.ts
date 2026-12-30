import { mentionedNames } from '@fauve/shared';

import {
  caretHolder,
  caretRange,
  chipBeside,
  chipBot,
  chipName,
  chipOver,
  couldGrow,
  cursorRange,
  draftCaret,
  draftLength,
  draftPieces,
  draftSlice,
  draftText,
  draftView,
  flattenDraft,
  insertText,
  insertWords,
  nameAtEnd,
  overWholeChips,
  placeDraftCaret,
  removeChip,
  replaceDraft,
  restoreDraft,
  selectDraft,
  settleCaret,
  settleDraft,
  stepOverChip,
  typedTag,
  withoutHolders,
} from '@/modules/bots/presentation/chat-composer/rich-draft';

const bugFixer = { id: 'b2', name: 'Bug Fixer', appearance: null };

function field(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

function caretAt(node: Node, offset: number): void {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = document.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
}

afterEach(() => {
  document.body.replaceChildren();
  document.getSelection()?.removeAllRanges();
});

describe('draftText', () => {
  it('reads plain text and the @name a chip stands for', () => {
    const root = field(
      'ask <span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span> now',
    );
    expect(draftText(root)).toBe('ask @Bug Fixer now');
  });

  it('keeps two cards with nothing between them two tags for the gateway', () => {
    const tag = (name: string): string =>
      `<span class="golem-tag" data-tag="${name}" data-bot-id="b" contenteditable="false">@${name}</span>`;
    const root = field(`${tag('Bug Fixer')}${tag('Dora')}`);
    expect(draftText(root)).toBe('@Bug Fixer\u00a0@Dora');
    settleDraft(root);
    expect(draftText(root)).toBe('@Bug Fixer\u00a0@Dora');
    expect(mentionedNames(draftText(root), ['Bug Fixer', 'Dora'])).toEqual(['Bug Fixer', 'Dora']);
  });

  it('turns the browser line elements into message lines and drops the closing break', () => {
    const root = field('one<div>two</div><div><br></div>');
    expect(draftText(root)).toBe('one\ntwo');
    const typed = field('one<br>two<br>');
    expect(draftText(typed)).toBe('one\ntwo');
    const blank = field('one<br><br>two');
    expect(draftText(blank)).toBe('one\n\ntwo');
  });

  it('does not take a bare data-tag element for a card', () => {
    const root = field('<span data-tag="Bug Fixer">x</span> now');
    caretAt(root, 1);
    expect(draftText(root)).toBe('x now');
    expect(chipBeside(root, false)).toBeNull();
  });

  it('sends a non-breaking space as the space it looks like', () => {
    expect(draftText(field('a&nbsp;b'))).toBe('a b');
  });

  it('holds newlines the composer typed itself, which a text node carries', () => {
    expect(draftText(field('one\ntwo\n'))).toBe('one\ntwo');
  });
});

describe('the caret in the draft', () => {
  it('counts a chip as the one character it sends', () => {
    const root = field(
      'ask <span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span> @B',
    );
    const text = root.lastChild as Text;
    caretAt(text, 3);
    expect(typedTag(root)).toMatchObject({ start: 6, query: 'B' });
  });

  it('finds the @name being typed on the current line', () => {
    const root = field('ask @Bug');
    caretAt(root.firstChild as Text, 8);
    expect(typedTag(root)).toMatchObject({ start: 4, query: 'Bug' });
  });

  it('does not take a chip for the @ being typed', () => {
    const root = field(
      '<span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span> @',
    );
    caretAt(root.lastChild as Text, 2);
    expect(typedTag(root)).toMatchObject({ start: 2, query: '' });
  });
});

describe('a typed name', () => {
  const names = ['Bug Fixer', 'Bug Fixer Watch', 'Doctor'];

  it('matches a whole name that ends at a boundary, longest first', () => {
    const text = 'ask @Bug Fixer Watch now';
    expect(nameAtEnd(text, 4, names)).toBe('Bug Fixer Watch');
    expect(nameAtEnd('ask @Bug Fixer now', 4, names)).toBe('Bug Fixer');
    expect(nameAtEnd('ask @Bug Fixe now', 4, names)).toBeNull();
    expect(nameAtEnd('ask @Bug Fixer', 4, names)).toBe('Bug Fixer');
  });

  it('waits while what was typed could still become a longer name', () => {
    expect(couldGrow('ask @Bug Fixer ', 4, names)).toBe(true);
    expect(couldGrow('ask @Bug Fixer now', 4, names)).toBe(false);
  });
});

describe('turning a name into a chip', () => {
  it('replaces the typed name, keeps one space, and leaves the caret after it', () => {
    const root = field('ask @Bug Fixer now');
    const chip = chipOver(root, 4, 14, bugFixer);
    expect(chip).not.toBeNull();
    expect(draftText(root)).toBe('ask @Bug Fixer now');
    expect(root.querySelectorAll('[data-tag]')).toHaveLength(1);
    expect(chipName(chip as HTMLElement)).toBe('Bug Fixer');
    expect(chipBot(chip as HTMLElement)).toBe('b2');
    const text = root.lastChild as Text;
    expect(document.getSelection()?.anchorNode).toBe(text);
    expect(document.getSelection()?.anchorOffset).toBe(1);
  });

  it('keeps a mark the user typed beside the name, with no space of its own', () => {
    const root = field('ask @Bug Fixer, hello');
    chipOver(root, 4, 14, bugFixer);
    expect(draftText(root)).toBe('ask @Bug Fixer, hello');
    expect(root.querySelectorAll('[data-tag]')).toHaveLength(1);
  });

  it('replaces a name that ends the draft and adds the space', () => {
    const root = field('@Bug Fixer');
    chipOver(root, 0, 10, bugFixer);
    expect(draftText(root)).toBe('@Bug Fixer ');
    expect((root.lastChild as Text).textContent).toBe(' ');
  });
});

describe('removing a chip', () => {
  function chipped(): HTMLElement {
    const root = field(
      'ask <span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span> now',
    );
    const chip = root.querySelector('[data-tag]') as HTMLElement;
    caretAt(chip.nextSibling as Text, 0);
    return root;
  }

  it('finds the chip right before the caret', () => {
    const root = chipped();
    expect(chipName(chipBeside(root, false) as HTMLElement)).toBe('Bug Fixer');
    expect(chipBeside(root, true)).toBeNull();
  });

  it('finds the chip right after the caret too', () => {
    const root = field(
      'ask <span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span> now',
    );
    const chip = root.querySelector('[data-tag]') as HTMLElement;
    caretAt(chip.previousSibling as Text, 4);
    expect(chipBeside(root, true)).toBe(chip);
  });

  it('removes it whole, with the space that held it apart, and keeps the caret', () => {
    const root = chipped();
    removeChip(root, chipBeside(root, false) as HTMLElement);
    expect(draftText(root)).toBe('ask now');
    expect(root.querySelector('[data-tag]')).toBeNull();
  });

  it('keeps the mention apart from the next word when the space is deleted', () => {
    const root = field(
      'ask <span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span>now',
    );
    expect(draftText(root)).toBe('ask @Bug Fixer\u00a0now');
  });

  it('does not reach past words to the card when the caret sits on a boundary', () => {
    const root = field(
      '<span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span> now',
    );
    caretAt(root, 2);
    expect(chipBeside(root, false)).toBeNull();
    caretAt(root, 1);
    expect(chipBeside(root, true)).toBeNull();
  });

  it('leaves the caret alone when a card forms before text already typed', () => {
    const root = field('ask @Bug Fixer later');
    const text = root.firstChild as Text;
    caretAt(text, text.length);
    chipOver(root, 4, 14, bugFixer, false);
    const anchor = document.getSelection()?.anchorNode as Text | null;
    expect(anchor?.data).toBe(' later');
    expect(document.getSelection()?.anchorOffset).toBe(6);
  });

  it('leaves the caret inside the field when the replaced run ends on a card', () => {
    const root = field(
      '<span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span>',
    );
    chipOver(root, 0, 1, bugFixer);
    expect(root.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
  });

  it('keeps the space a word before the card needed', () => {
    const root = field(
      'ask<span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span> now',
    );
    const chip = root.querySelector('[data-tag]') as HTMLElement;
    caretAt(root, 2);
    removeChip(root, chip);
    expect(draftText(root)).toBe('ask now');
  });

  it('leaves a word that followed the card its own space', () => {
    const root = field(
      'ask <span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span>now',
    );
    const chip = root.querySelector('[data-tag]') as HTMLElement;
    caretAt(chip.parentNode as Node, 2);
    removeChip(root, chip);
    expect(draftText(root)).toBe('ask now');
  });

  it('removes a chip at the end without leaving a trailing space', () => {
    const root = field(
      'ask <span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span>',
    );
    const chip = root.querySelector('[data-tag]') as HTMLElement;
    caretAt(
      chip.nextSibling?.nodeType === Node.TEXT_NODE
        ? (chip.nextSibling as Text)
        : (chip.parentNode as Node),
      0,
    );
    removeChip(root, chip);
    expect(draftText(root)).toBe('ask');
  });
});

describe('the caret beside a card', () => {
  const card =
    '<span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span>';

  function caret(): { node: Node | null; offset: number } {
    const selection = document.getSelection() as Selection;
    return { node: selection.focusNode, offset: selection.focusOffset };
  }

  it('gives a card that ends the draft a holder, and puts the caret in it', () => {
    const root = field(`tell ${card}`);
    caretAt(root, 2);
    settleDraft(root);
    const holder = root.lastChild as Text;
    expect(holder.data).toBe(caretHolder);
    expect(caret()).toEqual({ node: holder, offset: 1 });
    expect(draftText(root)).toBe('tell @Bug Fixer');
  });

  it('holds the caret before a card that starts the draft, and after one a line follows', () => {
    const root = field(`${card}\nnext`);
    settleDraft(root);
    expect((root.firstChild as Text).data).toBe(caretHolder);
    expect((root.lastChild as Text).data).toBe(`${caretHolder}\nnext`);
    expect(draftText(root)).toBe('@Bug Fixer\nnext');
  });

  it('holds the caret between two cards with one holder', () => {
    const root = field(`${card}${card}`);
    settleDraft(root);
    expect(root.childNodes).toHaveLength(5);
    expect((root.childNodes[2] as Text).data).toBe(caretHolder);
  });

  it('adds no holder where a word on the line already holds the caret', () => {
    const root = field(`tell ${card} now`);
    settleDraft(root);
    expect(root.textContent).toBe('tell @Bug Fixer now');
  });

  it('takes the holder away once a word is typed beside the card, and keeps the caret', () => {
    const root = field(`tell ${card}${caretHolder}a`);
    const text = root.lastChild as Text;
    caretAt(text, 2);
    settleDraft(root);
    expect(text.data).toBe('a');
    expect(caret()).toEqual({ node: text, offset: 1 });
  });

  it('takes away a holder no card needs, and one that was pasted', () => {
    const root = field(`a${caretHolder}b`);
    settleDraft(root);
    expect(root.textContent).toBe('ab');
  });

  it('keeps a selected run on the same words when a holder goes', () => {
    const root = field(`${card}${caretHolder}hello`);
    const text = root.lastChild as Text;
    (document.getSelection() as Selection).setBaseAndExtent(text, 2, text, 6);
    settleDraft(root);
    expect(text.data).toBe('hello');
    expect((document.getSelection() as Selection).toString()).toBe('ello');
  });

  it('does not count a holder as a draft character', () => {
    const root = field(`${card}${caretHolder}`);
    settleDraft(root);
    caretAt(root.lastChild as Text, 1);
    expect(draftText(root)).toBe('@Bug Fixer');
    expect(typedTag(root)).toBeNull();
    expect(withoutHolders(root.textContent ?? '')).toBe('@Bug Fixer');
  });

  it('finds the card through its holder, for Backspace and Delete', () => {
    const root = field(`tell ${card}`);
    settleDraft(root);
    const chip = root.querySelector('[data-tag]') as HTMLElement;
    caretAt(root.lastChild as Text, 1);
    expect(chipBeside(root, false)).toBe(chip);
    const first = field(card);
    settleDraft(first);
    caretAt(first.firstChild as Text, 0);
    expect(chipBeside(first, true)).toBe(first.querySelector('[data-tag]'));
  });

  it('does not take the card after a word when the caret starts that word', () => {
    const root = field(`now${card}`);
    caretAt(root.firstChild as Text, 0);
    expect(chipBeside(root, true)).toBeNull();
  });

  it('removes a card with its holders, and leaves the words', () => {
    const root = field(`tell ${card}`);
    settleDraft(root);
    removeChip(root, root.querySelector('[data-tag]') as HTMLElement);
    settleDraft(root);
    expect(root.textContent).toBe('tell');
    expect(root.contains(caret().node)).toBe(true);
  });

  it('crosses a card in one arrow press, each way', () => {
    const root = field(`tell ${card} now`);
    const before = root.firstChild as Text;
    const after = root.lastChild as Text;
    caretAt(before, 5);
    expect(stepOverChip(root, true, false)).toBe(true);
    expect(caret()).toEqual({ node: after, offset: 0 });
    expect(stepOverChip(root, false, false)).toBe(true);
    expect(caret()).toEqual({ node: before, offset: 5 });
  });

  it('crosses a card and its holder together', () => {
    const root = field(`tell ${card}`);
    settleDraft(root);
    const holder = root.lastChild as Text;
    caretAt(root.firstChild as Text, 5);
    expect(stepOverChip(root, true, false)).toBe(true);
    expect(caret()).toEqual({ node: holder, offset: 1 });
    expect(stepOverChip(root, false, false)).toBe(true);
    expect(caret()).toEqual({ node: root.firstChild, offset: 5 });
  });

  it('leaves the arrow to the browser when a word is next', () => {
    const root = field(`tell ${card} now`);
    caretAt(root.firstChild as Text, 4);
    expect(stepOverChip(root, true, false)).toBe(false);
    caretAt(root.lastChild as Text, 1);
    expect(stepOverChip(root, false, false)).toBe(false);
  });

  it('grows the selection over a card with Shift, and leaves a plain arrow on a selection', () => {
    const root = field(`tell ${card} now`);
    const before = root.firstChild as Text;
    caretAt(before, 5);
    expect(stepOverChip(root, true, true)).toBe(true);
    const selection = document.getSelection() as Selection;
    expect(selection.isCollapsed).toBe(false);
    expect(selection.anchorNode).toBe(before);
    expect(selection.focusNode).toBe(root.lastChild);
    expect(stepOverChip(root, true, false)).toBe(false);
  });

  it('moves a caret the browser left on the field, or inside a card, beside the card', () => {
    const root = field(`tell ${card}`);
    settleDraft(root);
    const holder = root.lastChild as Text;
    caretAt(root, 2);
    settleCaret(root);
    expect(caret()).toEqual({ node: holder, offset: 1 });
    caretAt((root.querySelector('[data-tag]') as HTMLElement).firstChild as Text, 3);
    settleCaret(root);
    expect(caret()).toEqual({ node: holder, offset: 1 });
    caretAt(holder, 0);
    settleCaret(root);
    expect(caret()).toEqual({ node: holder, offset: 1 });
  });

  it('moves a caret left past the holder, before a closing break, back into the holder', () => {
    const root = field(`tell ${card}${caretHolder}<br>`);
    const holder = root.childNodes[2] as Text;
    caretAt(root, 3);
    settleCaret(root);
    expect(caret()).toEqual({ node: holder, offset: 1 });
  });

  it('keeps the caret before the holder of a card that starts the draft', () => {
    const root = field(card);
    settleDraft(root);
    const holder = root.firstChild as Text;
    caretAt(holder, 1);
    settleCaret(root);
    expect(caret()).toEqual({ node: holder, offset: 0 });
  });

  it('leaves a selected run and a caret among words alone', () => {
    const root = field(`tell ${card} now`);
    const text = root.firstChild as Text;
    caretAt(text, 2);
    settleCaret(root);
    expect(caret()).toEqual({ node: text, offset: 2 });
  });

  it('leaves a selected run that ends right beside a card as it is', () => {
    const root = field(`tell ${card}`);
    settleDraft(root);
    const selection = document.getSelection() as Selection;
    selection.setBaseAndExtent(root.firstChild as Text, 1, root, 2);
    settleCaret(root);
    expect(selection.anchorNode).toBe(root.firstChild);
    expect(selection.anchorOffset).toBe(1);
    expect(selection.focusNode).toBe(root);
    expect(selection.focusOffset).toBe(2);
  });

  it('grows a range that ends inside a card to the whole card', () => {
    const root = field(`tell ${card} now`);
    const chip = root.querySelector('.golem-tag') as HTMLElement;
    const name = chip.firstChild as Text;
    const range = document.createRange();
    range.setStart(name, 2);
    range.setEnd(name, 4);
    expect(overWholeChips(root, range)).toBe(true);
    expect(range.startContainer).toBe(root);
    expect(range.startOffset).toBe(1);
    expect(range.endContainer).toBe(root);
    expect(range.endOffset).toBe(2);
    const words = document.createRange();
    words.setStart(root.firstChild as Text, 1);
    words.setEnd(root.firstChild as Text, 3);
    expect(overWholeChips(root, words)).toBe(false);
    expect(words.toString()).toBe('el');
  });
});

describe('the draft as the vim keys read it', () => {
  const chip = (name: string, id: string): string =>
    `<span class="golem-tag" data-tag="${name}" data-bot-id="${id}" contenteditable="false">@${name}</span>`;

  it('reads a card as one character and keeps every line, the closing one too', () => {
    const root = field(`ask ${chip('Bug Fixer', 'b2')}${caretHolder}\nnow\n`);
    expect(draftView(root)).toBe('ask \u0000\nnow\n');
    expect(draftSlice(root, 0, 6)).toBe('ask @Bug Fixer\n');
  });

  it('counts the caret in draft characters, past a card and its caret holder', () => {
    const root = field(`ask ${chip('Bug Fixer', 'b2')}${caretHolder}\nnow`);
    const last = root.lastChild as Text;
    caretAt(last, 3);
    expect(draftCaret(root)).toBe(7);
    placeDraftCaret(root, 4);
    expect(draftCaret(root)).toBe(4);
    placeDraftCaret(root, 99);
    expect(draftCaret(root)).toBe(draftView(root).length);
  });

  it('replaces a run with plain text, and a card in it goes whole', () => {
    const root = field(`ask ${chip('Bug Fixer', 'b2')} now`);
    replaceDraft(root, 2, 5, 'X');
    expect(draftText(root)).toBe('asX now');
    expect(root.querySelector('.golem-tag')).toBeNull();
    replaceDraft(root, 0, 0, '> ');
    expect(draftText(root)).toBe('> asX now');
  });

  it('rewrites browser line elements as text lines, keeping the caret and the cards', () => {
    const botOf = (piece: { id: string; name: string }) => ({ ...piece, appearance: null });
    const root = field(`one<div>tw${chip('Dora', 'b3')}</div><div><br></div><div>six</div>`);
    const six = root.querySelectorAll('div')[2]?.firstChild as Text;
    caretAt(six, 1);
    expect(flattenDraft(root, botOf)).toBe(true);
    expect(root.querySelector('div, br')).toBeNull();
    expect(draftView(root)).toBe('one\ntw\u0000\n\nsix');
    expect(draftCaret(root)).toBe(draftView(root).indexOf('six') + 1);
    replaceDraft(root, 7, 7, 'X');
    expect(draftText(root)).toBe('one\ntw@Dora\u00a0X\n\nsix');
    expect(flattenDraft(root, botOf)).toBe(false);
  });

  it('selects a run of draft characters from either end, a card counted as one', () => {
    const root = field(`ask ${chip('Bug Fixer', 'b2')} now`);
    selectDraft(root, 2, 6, false);
    const selection = document.getSelection() as Selection;
    expect(withoutHolders(selection.toString())).toBe('k @Bug Fixer ');
    expect(root.contains(selection.focusNode)).toBe(true);
    selectDraft(root, 0, 3, true);
    expect(selection.toString()).toBe('ask');
    expect(selection.anchorOffset).toBe(3);
    expect(selection.focusOffset).toBe(0);
  });

  it('finds the letter or the whole card under the caret, and nothing at a line end', () => {
    const root = field(`ab ${chip('Dora', 'b3')} c\nd`);
    placeDraftCaret(root, 1);
    expect(cursorRange(root)?.toString()).toBe('b');
    placeDraftCaret(root, 3);
    const card = cursorRange(root);
    expect(card?.startContainer).toBe(root);
    expect(withoutHolders(card?.toString() ?? '')).toBe('@Dora');
    placeDraftCaret(root, 6);
    expect(cursorRange(root)).toBeNull();
    placeDraftCaret(root, 8);
    expect(cursorRange(root)).toBeNull();
    selectDraft(root, 0, 2, false);
    expect(cursorRange(root)).toBeNull();
  });

  it('keeps the draft as words and cards, and puts it back with the same cards', () => {
    const root = field(`hi ${chip('Bug Fixer', 'b2')} there`);
    const pieces = draftPieces(root);
    expect(pieces).toEqual(['hi ', { id: 'b2', name: 'Bug Fixer' }, ' there']);
    root.replaceChildren('gone');
    restoreDraft(root, pieces, (piece) => ({ ...piece, appearance: null }));
    expect(draftText(root)).toBe('hi @Bug Fixer there');
    const card = root.querySelector<HTMLElement>('.golem-tag');
    expect(card === null ? null : chipBot(card)).toBe('b2');
  });
});

describe('a line break that ends the draft', () => {
  const mark = 'br[data-draft-end]';

  it('gets a marked <br> after it, with the caret before the mark, so the new line shows', () => {
    const root = field('hello\n');
    caretAt(root.firstChild as Text, 6);
    settleDraft(root);
    expect(root.querySelectorAll(mark).length).toBe(1);
    expect(root.lastChild).toBe(root.querySelector(mark));
    expect(draftCaret(root)).toBe(6);
    const selection = document.getSelection() as Selection;
    expect(selection.focusNode).toBe(root);
    expect(selection.focusOffset).toBe(1);
    expect(draftLength(root)).toBe(5);
  });

  it('moves a caret the browser leaves at the end of the break to before the mark', () => {
    const root = field('hello\n');
    settleDraft(root);
    caretAt(root.firstChild as Text, 6);
    settleCaret(root);
    const selection = document.getSelection() as Selection;
    expect(selection.focusNode).toBe(root);
    expect(selection.focusOffset).toBe(1);
    expect(draftCaret(root)).toBe(6);
    caretAt(root.firstChild as Text, 5);
    settleCaret(root);
    expect(selection.focusNode).toBe(root.firstChild);
    expect(selection.focusOffset).toBe(5);
    selection.setBaseAndExtent(root.firstChild as Text, 0, root.firstChild as Text, 6);
    settleCaret(root);
    expect(selection.focusNode).toBe(root.firstChild);
    expect(selection.focusOffset).toBe(6);
  });

  it('puts the caret before the mark after a typed break, as Shift+Enter writes it', () => {
    const root = field('hello');
    caretAt(root.firstChild as Text, 5);
    insertText(root, '\n');
    settleDraft(root);
    const selection = document.getSelection() as Selection;
    expect(root.lastChild).toBe(root.querySelector(mark));
    expect(selection.focusNode).toBe(root);
    expect(selection.focusOffset).toBe(root.childNodes.length - 1);
    expect(draftText(root)).toBe('hello');
    insertText(root, 'world');
    settleDraft(root);
    expect(draftText(root)).toBe('hello\nworld');
    expect(root.querySelector(mark)).toBeNull();
  });

  it('is never a draft character: the text, length, view and pieces read without it', () => {
    const root = field('hello\n');
    settleDraft(root);
    expect(draftText(root)).toBe('hello');
    expect(draftView(root)).toBe('hello\n');
    expect(draftPieces(root)).toEqual(['hello\n']);
    settleDraft(root);
    expect(root.querySelectorAll(mark).length).toBe(1);
  });

  it('goes as soon as words follow the break, and a break in the middle gets none', () => {
    const root = field('hello\n');
    settleDraft(root);
    (root.firstChild as Text).appendData('X');
    settleDraft(root);
    expect(root.querySelector(mark)).toBeNull();
    expect(draftText(root)).toBe('hello\nX');
    const middle = field('hel\nlo');
    settleDraft(middle);
    expect(middle.querySelector(mark)).toBeNull();
  });

  it('keeps the end of the draft before it for the caret and the vim keys', () => {
    const root = field('hello\n');
    settleDraft(root);
    placeDraftCaret(root, 6);
    const selection = document.getSelection() as Selection;
    expect(selection.focusNode).toBe(root);
    expect(selection.focusOffset).toBe(1);
    expect(flattenDraft(root, () => bugFixer)).toBe(false);
    replaceDraft(root, 6, 6, 'more');
    settleDraft(root);
    expect(draftText(root)).toBe('hello\nmore');
    expect(root.querySelector(mark)).toBeNull();
  });
});

describe('insertWords', () => {
  const chip =
    '<span class="golem-tag" data-tag="Bug Fixer" data-bot-id="b2" contenteditable="false">@Bug Fixer</span>';

  function say(root: HTMLElement, words: readonly string[]): void {
    let point = caretRange(root);
    for (const word of words) {
      point = insertWords(root, point, word, 100);
      settleDraft(root, point);
    }
  }

  it('keeps the words in order where the text beside a chip is written anew', () => {
    const before = field(chip);
    settleDraft(before);
    caretAt(before.firstChild as Text, 0);
    say(before, ['One.', 'Two.']);
    expect(draftText(before)).toBe('One. Two. @Bug Fixer');
    const after = field(chip);
    settleDraft(after);
    caretAt(after.lastChild as Text, 1);
    say(after, ['One.', 'Two.']);
    expect(draftText(after)).toBe('@Bug Fixer One. Two.');
  });

  it('does not split the text the caret may be in', () => {
    const root = field('hello world');
    const text = root.firstChild as Text;
    caretAt(text, 5);
    say(root, ['big']);
    expect(text.data).toBe('hello big world');
  });

  it('starts a line without a space', () => {
    const root = field('hello\n');
    settleDraft(root);
    placeDraftCaret(root, 6);
    say(root, ['There.', 'Again.']);
    expect(draftText(root)).toBe('hello\nThere. Again.');
  });
});
