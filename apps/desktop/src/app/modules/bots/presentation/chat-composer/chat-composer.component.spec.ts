import { Component, input, signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  messageMaxLength,
  type BotTurn,
  type BoardSummary,
  type OwnerFile,
  type SketchSummary,
} from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import { ProjectFocusState, focusOnScope } from '@/modules/bots/core/rules/project-focus';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ComposerDraftsFacade } from '@/modules/bots/application/facades/composer-drafts.facade';
import { ReloadGuard } from '@/core/reload-guard';
import {
  ChatComposer,
  type ComposedMessage,
} from '@/modules/bots/presentation/chat-composer/chat-composer.component';
import {
  caretHolder,
  draftCaret,
  draftText,
  draftView,
} from '@/modules/bots/presentation/chat-composer/rich-draft';
import { Preferences } from '@/core/preferences';
import { VoiceDictation } from '@/modules/bots/presentation/voice-dictation/voice-dictation.component';
import { VoiceFacade, type VoicePhase } from '@/modules/bots/application/facades/voice.facade';

@Component({ selector: 'fauve-voice-dictation', template: '' })
class FakeDictation {
  readonly draft = input.required<string>();
}

/** A dictation whose words come when the test says so. */
class ComposerVoice {
  readonly status = signal(null);
  readonly offered = signal(true);
  readonly calling = signal(false);
  readonly phase = signal<VoicePhase>('idle');
  readonly draft = signal<string | null>(null);
  readonly callRequested = { next: vi.fn() };
  private readonly words = signal<Record<string, string>>({});
  private target = '';
  private ending: Promise<boolean> | null = null;
  private ended: (written: boolean) => void = () => undefined;

  begin(draft: string): void {
    this.target = draft;
    this.draft.set(draft);
    this.phase.set('recording');
  }

  say(text: string): void {
    this.words.update((words) => ({ ...words, [this.target]: text }));
  }

  takeWords(draft: string): string {
    const words = this.words()[draft] ?? '';
    if (words) this.words.set({});
    return words;
  }

  readonly finish = vi.fn(() => {
    this.phase.set('transcribing');
    return (this.ending ??= new Promise<boolean>((resolve) => (this.ended = resolve)));
  });

  readonly cancel = vi.fn(() => {
    this.ending = null;
    this.ended = () => undefined;
    this.draft.set(null);
    this.phase.set('idle');
  });

  end(tail: string): void {
    if (tail) this.say(tail);
    this.ending = null;
    this.draft.set(null);
    this.phase.set('idle');
    this.ended(true);
  }

  fail(): void {
    this.ending = null;
    this.phase.set('idle');
    this.ended(false);
  }
}

class ComposerFacade {
  readonly bots = signal([
    { id: 'b1', name: 'Chef des Golems', appearance: null },
    { id: 'b2', name: 'Docteur Golem', appearance: null },
    { id: 'b3', name: 'Dora', appearance: null },
    { id: 'b4', name: 'Dora Deux', appearance: null },
  ]);
  readonly selectedBotId = signal<string | null>('b1');
  readonly replyingTo = signal<{ content: string } | null>(null);
  readonly offline = signal(false);
  readonly sent: string[] = [];
  readonly openTurns = signal<readonly BotTurn[]>([]);
  readonly stoppingTurn = signal<string | null>(null);
  readonly stopped: string[] = [];

  stopTurn(turnId: string): void {
    this.stopped.push(turnId);
    this.stoppingTurn.set(turnId);
  }

  replyTo(message: { content: string } | null): void {
    this.replyingTo.set(message);
  }

  refuse = false;
  readonly aimed: (string | undefined)[] = [];
  readonly images: (string | undefined)[] = [];
  readonly files: (readonly OwnerFile[] | undefined)[] = [];

  send(
    content: string,
    image?: string,
    _replying?: boolean,
    sessionId?: string,
    files?: readonly OwnerFile[],
  ): boolean {
    if (this.refuse) {
      return false;
    }
    this.sent.push(content);
    this.aimed.push(sessionId);
    this.images.push(image);
    this.files.push(files);
    return true;
  }
}

class ComposerSessions {
  readonly filter = signal<string | null>(null);
  readonly clearFilter = () => this.filter.set(null);
  readonly prepareDraft = vi.fn();
  readonly target = signal<string | null>(null);

  takeTarget(): string | null {
    const target = this.target();
    this.target.set(null);
    return target;
  }
}

describe('ChatComposer', () => {
  let facade: ComposerFacade;
  let voice: ComposerVoice;
  let sessions: ComposerSessions;
  let sketches = signal<SketchSummary[]>([]);
  let boards = signal<BoardSummary[]>([]);
  let sketchReads = 0;

  beforeEach(() => {
    localStorage.clear();
    facade = new ComposerFacade();
    voice = new ComposerVoice();
    sessions = new ComposerSessions();
    sketches = signal<SketchSummary[]>([]);
    boards = signal<BoardSummary[]>([]);
    sketchReads = 0;
    TestBed.configureTestingModule({
      providers: [
        { provide: BotsFacade, useValue: facade },
        { provide: VoiceFacade, useValue: voice },
        { provide: SessionsFacade, useValue: sessions },
        {
          provide: TagsFacade,
          useValue: {
            sketches,
            boards,
            ensure: () => {
              if (sketchReads === 0) {
                sketchReads = 1;
              }
            },
          },
        },
      ],
    });
    TestBed.overrideComponent(ChatComposer, {
      remove: { imports: [VoiceDictation] },
      add: { imports: [FakeDictation] },
    });
  });

  it('disables browser spelling and grammar checks in the message field', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    expect(editorOf(fixture.nativeElement).getAttribute('spellcheck')).toBe('false');
  });

  it('prepares a private agent at focus, coalesces typing, and refreshes a long draft', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement as HTMLElement);
    field.dispatchEvent(new FocusEvent('focus'));
    expect(sessions.prepareDraft.mock.calls).toEqual([[]]);
    type(field, 'Bon');
    expect(sessions.prepareDraft).toHaveBeenCalledOnce();
    const time = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 21000);
    try {
      type(field, 'Bonjour');
      expect(sessions.prepareDraft).toHaveBeenCalledTimes(2);
      expect(facade.sent).toEqual([]);
    } finally {
      time.mockRestore();
    }
  });

  it('prepares once when a new private draft starts without sending any text', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement as HTMLElement);
    type(field, 'C');
    type(field, 'C’est quoi un jeu triple A ?');
    expect(sessions.prepareDraft.mock.calls).toEqual([[]]);
    type(field, '');
    facade.offline.set(true);
    type(field, 'offline');
    expect(sessions.prepareDraft).toHaveBeenCalledOnce();
    expect(facade.sent).toEqual([]);
  });

  it('ends with one button beside the microphone: Call without content, Send with some', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const slot = (): (string | null)[] => {
      fixture.detectChanges();
      const last: (string | null)[] = [];
      let next = host.querySelector('fauve-voice-dictation')!.nextElementSibling;
      for (; next !== null; next = next.nextElementSibling) {
        last.push(next.getAttribute('aria-label'));
      }
      return last;
    };
    expect(slot()).toEqual(['Start voice call']);
    host.querySelector<HTMLButtonElement>('.call')!.click();
    expect(voice.callRequested.next).toHaveBeenCalledOnce();
    type(editorOf(host), ' ');
    expect(slot()).toEqual(['Start voice call']);
    type(editorOf(host), 'draft');
    expect(slot()).toEqual(['Send']);
    type(editorOf(host), '');
    fixture.componentInstance.attachments.set([
      {
        id: 1,
        kind: 'file',
        name: 'notes.pdf',
        mimeType: 'application/pdf',
        dataBase64: 'AAAA',
        size: 3,
        preview: null,
      },
    ]);
    expect(slot()).toEqual(['Send']);
    fixture.componentInstance.attachments.set([]);
    expect(slot()).toEqual(['Start voice call']);
    voice.calling.set(true);
    expect(slot()).toEqual(['Send']);
    voice.calling.set(false);
    voice.phase.set('recording');
    expect(slot()).toEqual(['Send']);
  });

  it('starts no call on the second tap of a double tap on Send', () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    try {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;
      type(editorOf(host), 'draft');
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('.send')!.click();
      fixture.detectChanges();
      expect(facade.sent).toEqual(['draft']);
      time.mockReturnValue(10_200);
      host.querySelector<HTMLButtonElement>('.call')!.click();
      expect(voice.callRequested.next).not.toHaveBeenCalled();
      time.mockReturnValue(10_800);
      host.querySelector<HTMLButtonElement>('.call')!.click();
      expect(voice.callRequested.next).toHaveBeenCalledOnce();
    } finally {
      time.mockRestore();
    }
  });

  function micOf(fixture: ComponentFixture<ChatComposer>): FakeDictation {
    return fixture.debugElement.query(By.directive(FakeDictation))
      .componentInstance as FakeDictation;
  }

  function editorOf(host: HTMLElement): HTMLElement {
    return host.querySelector('[role="textbox"]') as HTMLElement;
  }

  function caret(node: Node, offset: number): void {
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    const selection = document.getSelection() as Selection;
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function caretAtEnd(editor: HTMLElement): void {
    const last = editor.lastChild ?? editor;
    caret(
      last,
      last.nodeType === Node.TEXT_NODE ? (last.textContent ?? '').length : last.childNodes.length,
    );
  }

  function type(editor: HTMLElement, text: string): void {
    editor.textContent = text;
    caretAtEnd(editor);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function beforeInput(editor: HTMLElement, inputType: string, data?: string): boolean {
    const event = new InputEvent('beforeinput', { inputType, data, cancelable: true });
    editor.dispatchEvent(event);
    return event.defaultPrevented;
  }

  function paste(editor: HTMLElement, text: string, html = ''): Event {
    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        getData: (type: string) =>
          type === 'text/plain' ? text : type === 'text/html' ? html : '',
      },
    });
    editor.dispatchEvent(event);
    return event;
  }

  function tagNames(editor: HTMLElement): string[] {
    return [...editor.querySelectorAll('.golem-tag .golem-tag-name')].map(
      (name) => name.textContent ?? '',
    );
  }

  function touchEnd(x: number, y: number): Event {
    const event = new Event('touchend', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'changedTouches', { value: [{ clientX: x, clientY: y }] });
    return event;
  }

  function placeSend(send: HTMLElement): void {
    send.getBoundingClientRect = () =>
      ({ left: 300, right: 344, top: 700, bottom: 744, width: 44, height: 44 }) as DOMRect;
  }

  it('sends on the first tap while the keyboard is up, and the field keeps its focus', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    const field = editorOf(host);
    field.focus();
    type(field, 'ship it');
    fixture.detectChanges();
    const send = host.querySelector('.send') as HTMLButtonElement;
    placeSend(send);

    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    send.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);

    const lift = touchEnd(320, 720);
    send.dispatchEvent(lift);
    expect(lift.defaultPrevented).toBe(true);
    expect(facade.sent).toEqual(['ship it']);
    expect(field.textContent).toBe('');
    expect(document.activeElement).toBe(field);
    host.remove();
  });

  it('sends nothing when the finger slid off Send before it lifted', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    type(editorOf(host), 'not yet');
    fixture.detectChanges();
    const send = host.querySelector('.send') as HTMLButtonElement;
    placeSend(send);

    const lift = touchEnd(200, 720);
    send.dispatchEvent(lift);

    expect(lift.defaultPrevented).toBe(false);
    expect(facade.sent).toEqual([]);
    expect(draftText(editorOf(host))).toBe('not yet');
  });

  it('keeps the first keystrokes when the new golem gets focus before the next render', () => {
    facade.selectedBotId.set(null);
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    facade.selectedBotId.set('b1');
    field.dispatchEvent(new FocusEvent('focus'));
    type(field, 'early');
    fixture.detectChanges();
    expect(draftText(field)).toBe('early');
    const drafts = TestBed.inject(ComposerDraftsFacade);
    expect(drafts.read(drafts.key('b1'))?.pieces).toEqual(['early']);
  });

  it('restores a separate draft per golem and clears only an accepted send', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    const open = (id: string | null) => {
      facade.selectedBotId.set(id);
      fixture.detectChanges();
      return draftText(field);
    };
    const drafts = TestBed.inject(ComposerDraftsFacade);
    type(field, '  first\nsecond  ');
    expect(drafts.read(drafts.key('b1'))?.pieces).toEqual(['  first\nsecond  ']);
    expect(open('b2')).toBe('');
    type(field, 'only for b2');
    facade.refuse = true;
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(open('b1')).toBe('  first\nsecond  ');
    expect(open(null)).toBe('');
    expect(open('b2')).toBe('only for b2');
    facade.refuse = false;
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(facade.sent).toEqual(['only for b2']);
    expect(drafts.read(drafts.key('b2'))).toBeUndefined();
    expect(open('b1')).toBe('  first\nsecond  ');
    type(field, '');
    expect(open('b2')).toBe('');
    expect(open('b1')).toBe('');
    expect(drafts.pending()).toBe(false);
  });

  it('keeps mention chips and trailing line breaks across a remount without writing to local storage', () => {
    const first = TestBed.createComponent(ChatComposer);
    first.detectChanges();
    const field = editorOf(first.nativeElement);
    type(field, 'ask @Docteur Golem');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    const view = draftView(field);
    expect(view.endsWith('\n')).toBe(true);
    expect(tagNames(field)).toEqual(['Docteur Golem']);
    first.destroy();
    const next = TestBed.createComponent(ChatComposer);
    next.detectChanges();
    const restored = editorOf(next.nativeElement);
    expect(draftView(restored)).toBe(view);
    expect(tagNames(restored)).toEqual(['Docteur Golem']);
    expect(Object.values(localStorage).join('')).not.toContain('ask @');
  });

  it('isolates identical golem ids on different gateways', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const gateway = TestBed.inject(GatewayConnection);
    const initial = gateway.current();
    const field = editorOf(fixture.nativeElement);
    type(field, 'from here');
    gateway.save('https://another.test');
    fixture.detectChanges();
    expect(draftText(field)).toBe('');
    type(field, 'from there');
    gateway.save(initial);
    fixture.detectChanges();
    expect(draftText(field)).toBe('from here');
  });

  it('does not send the old field to a newly selected golem before the next render', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    type(field, 'private');
    facade.selectedBotId.set('b2');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(facade.sent).toEqual([]);
    fixture.detectChanges();
    expect(draftText(field)).toBe('');
  });

  describe('hosted by another page, as a channel', () => {
    function hosted(): {
      fixture: ComponentFixture<ChatComposer>;
      host: HTMLElement;
      posted: { text: string; attachments: readonly OwnerFile[] }[];
      done: (() => void)[];
    } {
      const posted: { text: string; attachments: readonly OwnerFile[] }[] = [];
      const done: (() => void)[] = [];
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.componentRef.setInput('sender', (message: ComposedMessage, sent: () => void) => {
        posted.push({ text: message.text, attachments: message.attachments });
        done.push(sent);
      });
      fixture.componentRef.setInput('placeholderText', 'Write to Builder…');
      fixture.detectChanges();
      return { fixture, host: fixture.nativeElement as HTMLElement, posted, done };
    }

    it('sends to the page, not the open golem, and clears once the page stored it', () => {
      const { fixture, host, posted, done } = hosted();
      const field = editorOf(host);
      expect(field.getAttribute('data-placeholder')).toBe('Write to Builder…');
      type(field, '  Add Apple Pay  ');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(posted).toEqual([{ text: 'Add Apple Pay', attachments: [] }]);
      expect(facade.sent).toEqual([]);
      expect(draftText(field)).toBe('  Add Apple Pay  ');
      done[0]?.();
      fixture.detectChanges();
      expect(field.textContent).toBe('');
    });

    it('leaves out the golem’s own controls: reply, stop, and call', () => {
      facade.openTurns.set([turn('t1', 'chat', 'Answering')]);
      facade.replyingTo.set({ content: 'an older message' });
      const { host } = hosted();
      expect(host.querySelector('.call')).toBeNull();
      expect(host.querySelector('.stop')).toBeNull();
      expect(host.querySelector('.reply-bar')).toBeNull();
      expect(host.querySelector('.photo-button')).not.toBeNull();
      expect(host.querySelector('fauve-voice-dictation')).not.toBeNull();
    });

    it('keeps Stop available while editing a report for the active golem', () => {
      facade.openTurns.set([turn('t1', 'chat', 'Answering')]);
      const { fixture, host } = hosted();
      fixture.componentRef.setInput('withTurns', true);
      fixture.componentRef.setInput('replyQuote', 'Daily QA');
      fixture.detectChanges();
      const field = editorOf(host);
      type(field, 'Please check it.');
      host.querySelector<HTMLButtonElement>('.stop')?.click();
      fixture.detectChanges();
      dialogButton(host, 'Stop').click();
      fixture.detectChanges();
      expect(facade.stopped).toEqual(['t1']);
      expect(draftText(field)).toBe('Please check it.');
      expect(host.querySelector('.reply-bar')?.textContent).toContain('Daily QA');
    });

    it('waits while the page takes no message, and still takes a draft', () => {
      const { fixture, host, posted } = hosted();
      fixture.componentRef.setInput('locked', true);
      fixture.detectChanges();
      const field = editorOf(host);
      const send = host.querySelector('.send') as HTMLButtonElement;
      expect(send.disabled).toBe(true);
      expect(field.getAttribute('contenteditable')).toBe('true');
      type(field, 'after the answer');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(posted).toEqual([]);
      expect(draftText(field)).toBe('after the answer');
    });

    it('hands the page a picked file with the words', async () => {
      const { fixture, host, posted } = hosted();
      const files = host.querySelectorAll<HTMLInputElement>('input[type="file"]')[1];
      const file = new File(['%PDF-1.7'], 'notes.pdf', { type: 'application/pdf' });
      Object.defineProperty(files, 'files', { value: [file], configurable: true });
      files.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      type(editorOf(host), 'read this');
      (host.querySelector('.send') as HTMLButtonElement).click();
      expect(posted).toEqual([
        {
          text: 'read this',
          attachments: [
            {
              name: 'notes.pdf',
              mimeType: 'application/pdf',
              dataBase64: btoa('%PDF-1.7'),
            },
          ],
        },
      ]);
    });
  });

  it('holds the reload guard while a message is being typed', () => {
    const guard = TestBed.inject(ReloadGuard);
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    type(field, 'half a thought');
    fixture.detectChanges();
    expect(guard.busy()).toBe(true);
    type(field, '   ');
    fixture.detectChanges();
    expect(guard.busy()).toBe(false);
    type(field, 'again');
    fixture.detectChanges();
    fixture.destroy();
    expect(guard.busy()).toBe(false);
  });

  const turn = (id: string, kind: BotTurn['kind'], label: string): BotTurn => ({
    id,
    kind,
    label,
    startedAt: '2026-11-24T20:00:00.000Z',
  });

  const dialog = (host: HTMLElement): HTMLElement | null =>
    host.querySelector<HTMLElement>('fauve-confirm-dialog [role="alertdialog"]');
  const dialogButton = (host: HTMLElement, label: string): HTMLButtonElement =>
    [...host.querySelectorAll<HTMLButtonElement>('fauve-confirm-dialog .dialog button')].find(
      (button) => button.textContent?.trim() === label,
    )!;
  function opened(turns: readonly BotTurn[]): {
    fixture: ComponentFixture<ChatComposer>;
    host: HTMLElement;
    stop: HTMLButtonElement;
  } {
    facade.openTurns.set(turns);
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    return { fixture, host, stop: host.querySelector('.stop') as HTMLButtonElement };
  }

  it('asks before stopping the golem’s only task, with Cancel first', () => {
    const { fixture, host, stop } = opened([turn('t1', 'chat', 'build the stop button')]);
    expect(stop.getAttribute('aria-label')).toBe('Stop');

    stop.focus();
    stop.click();
    fixture.detectChanges();
    TestBed.tick();
    expect(facade.stopped).toEqual([]);
    expect(host.querySelector('.stop-menu')).toBeNull();
    const asked = dialog(host)!;
    expect(asked).not.toBeNull();
    expect(asked.getAttribute('aria-modal')).toBe('true');
    expect(host.querySelector(`#${asked.getAttribute('aria-labelledby')}`)?.textContent).toBe(
      'Stop the current job?',
    );
    expect(host.querySelector(`#${asked.getAttribute('aria-describedby')}`)?.textContent).toContain(
      'Chat: “build the stop button”.',
    );
    expect(document.activeElement).toBe(dialogButton(host, 'Cancel'));
    expect(dialogButton(host, 'Stop').classList).toContain('danger');
  });

  it('stops the only task once when the owner confirms', () => {
    const { fixture, host, stop } = opened([turn('t1', 'chat', 'build the stop button')]);
    stop.click();
    fixture.detectChanges();
    dialogButton(host, 'Stop').click();
    fixture.detectChanges();
    expect(facade.stopped).toEqual(['t1']);
    expect(dialog(host)).toBeNull();
  });

  it('never stops the only task on Cancel, Escape, or the backdrop', () => {
    const { fixture, host, stop } = opened([turn('t1', 'chat', 'build the stop button')]);
    stop.click();
    fixture.detectChanges();
    dialogButton(host, 'Cancel').click();
    fixture.detectChanges();
    expect(dialog(host)).toBeNull();

    stop.click();
    fixture.detectChanges();
    dialog(host)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(dialog(host)).toBeNull();

    stop.click();
    fixture.detectChanges();
    host.querySelector<HTMLElement>('fauve-confirm-dialog .backdrop')!.click();
    fixture.detectChanges();
    expect(dialog(host)).toBeNull();
    expect(facade.stopped).toEqual([]);
  });

  it('asks which task to stop when the golem runs several, then asks to confirm that one', () => {
    const { fixture, host, stop } = opened([
      turn('t1', 'chat', 'build the stop button'),
      turn('t2', 'routine', 'Morning brief'),
    ]);
    expect(stop.getAttribute('aria-label')).toBe('Stop one of 2 tasks');
    expect(stop.getAttribute('aria-expanded')).toBe('false');

    stop.click();
    fixture.detectChanges();
    expect(stop.getAttribute('aria-expanded')).toBe('true');
    expect(dialog(host)).toBeNull();
    const items = [...host.querySelectorAll('.stop-menu [role="menuitem"]')];
    expect(items.map((item) => item.querySelector('.turn-kind')?.textContent)).toEqual([
      'Chat',
      'Routine',
    ]);
    expect(items.map((item) => item.querySelector('.turn-label')?.textContent)).toEqual([
      'build the stop button',
      'Morning brief',
    ]);

    (items[1] as HTMLButtonElement).click();
    fixture.detectChanges();
    TestBed.tick();
    expect(facade.stopped).toEqual([]);
    expect(host.querySelector('.stop-menu')).toBeNull();
    const asked = dialog(host)!;
    expect(host.querySelector(`#${asked.getAttribute('aria-labelledby')}`)?.textContent).toBe(
      'Stop this job?',
    );
    expect(host.querySelector(`#${asked.getAttribute('aria-describedby')}`)?.textContent).toBe(
      'Routine: “Morning brief”. Only this job stops; the other one keeps running.',
    );
    expect(document.activeElement).toBe(dialogButton(host, 'Cancel'));

    dialogButton(host, 'Stop').click();
    fixture.detectChanges();
    expect(facade.stopped).toEqual(['t2']);
    expect(dialog(host)).toBeNull();
  });

  it('keeps every task running when the owner cancels a pick among several', () => {
    const { fixture, host, stop } = opened([
      turn('t1', 'chat', 'build the stop button'),
      turn('t2', 'routine', 'Morning brief'),
      turn('t3', 'ask', 'Docteur Golem: check the build'),
    ]);
    stop.click();
    fixture.detectChanges();
    (host.querySelectorAll('.stop-menu [role="menuitem"]')[2] as HTMLButtonElement).click();
    fixture.detectChanges();
    TestBed.tick();
    expect(dialog(host)?.textContent).toContain('the other 2 keep running');
    dialogButton(host, 'Cancel').click();
    fixture.detectChanges();
    expect(dialog(host)).toBeNull();
    expect(document.activeElement).toBe(stop);
    expect(facade.stopped).toEqual([]);
  });

  it('drops the question when the task ends on its own, and stops nothing', () => {
    const { fixture, host, stop } = opened([
      turn('t1', 'chat', 'build the stop button'),
      turn('t2', 'routine', 'Morning brief'),
    ]);
    stop.click();
    fixture.detectChanges();
    (host.querySelectorAll('.stop-menu [role="menuitem"]')[0] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(dialog(host)).not.toBeNull();
    facade.openTurns.set([turn('t2', 'routine', 'Morning brief')]);
    fixture.detectChanges();
    expect(dialog(host)).toBeNull();
    expect(facade.stopped).toEqual([]);
  });

  it('drops the question when another golem opens', () => {
    const { fixture, host, stop } = opened([turn('t1', 'chat', 'build the stop button')]);
    stop.click();
    fixture.detectChanges();
    expect(dialog(host)).not.toBeNull();
    facade.selectedBotId.set('b2');
    fixture.detectChanges();
    expect(dialog(host)).toBeNull();
    expect(facade.stopped).toEqual([]);
  });

  it('closes the task menu with Escape, keeping the golem’s work running', () => {
    facade.openTurns.set([
      turn('t1', 'chat', 'build the stop button'),
      turn('t2', 'ask', 'Docteur Golem: check the build'),
    ]);
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    (host.querySelector('.stop') as HTMLButtonElement).click();
    fixture.detectChanges();
    (host.querySelector('.stop-menu [role="menuitem"]') as HTMLButtonElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    fixture.detectChanges();
    expect(host.querySelector('.stop-menu')).toBeNull();
    expect(facade.stopped).toEqual([]);
  });

  it('shows no stop control when the golem runs nothing', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.stop')).toBeNull();
  });

  it('shows the message being answered and cancels the reply with Escape', () => {
    facade.replyTo({ content: 'Max was born\non 18 July 2020' });
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.reply-text')?.textContent).toBe('Max was born on 18 July 2020');
    const field = editorOf(host);
    expect(document.activeElement).toBe(field);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(host.querySelector('.reply-bar')).toBeNull();
  });

  it('sends on Enter, keeps Shift+Enter for a new line, and clears the field', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    expect(field.getAttribute('data-placeholder')).toBe('Message Chef des Golems');
    type(field, 'hello');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(facade.sent).toEqual([]);
    expect(field.textContent).toBe('hello\n');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(facade.sent).toEqual(['hello']);
    expect(field.textContent).toBe('');
    expect(field.hasAttribute('data-empty')).toBe(true);
  });

  it('shows the line one Shift+Enter adds at the end at once, and sends no double break', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    type(field, 'hello');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    const mark = field.querySelector('br[data-draft-end]');
    expect(mark).not.toBeNull();
    expect(field.lastChild).toBe(mark);
    const range = (document.getSelection() as Selection).getRangeAt(0);
    expect(range.collapsed).toBe(true);
    expect(range.comparePoint(mark as Node, 0)).toBe(1);
    expect(range.startContainer).toBe(field);
    expect(field.childNodes[range.startOffset]).toBe(mark);
    expect(draftCaret(field)).toBe('hello\n'.length);
    expect(draftText(field)).toBe('hello');
    (mark?.previousSibling as Text).appendData('world');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(field.querySelector('br[data-draft-end]')).toBeNull();
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(facade.sent).toEqual(['hello\nworld']);
  });

  it('sends a draft that ends with a new line without it', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    type(field, 'hello');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(facade.sent).toEqual(['hello']);
    expect(field.querySelector('br')).toBeNull();
  });

  it('breaks a line in the middle of the draft as before, with no mark', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    type(field, 'hello');
    caret(field.firstChild as Text, 3);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(field.textContent).toBe('hel\nlo');
    expect(field.querySelector('br')).toBeNull();
    expect(draftText(field)).toBe('hel\nlo');
  });

  it('uses the filtered session for /btw and reveals its answer in the main chat', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    sessions.filter.set('session-1');
    type(field, '/btw What is still running?');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(facade.aimed).toEqual(['session-1']);
    expect(sessions.filter()).toBeNull();
  });

  it('sends to the session picked above the composer, for that one message only', () => {
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    sessions.target.set('new');
    type(field, 'write the changelog');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    type(field, 'and the docs');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(facade.sent).toEqual(['write the changelog', 'and the docs']);
    expect(facade.aimed).toEqual(['new', undefined]);

    sessions.target.set('session-1');
    facade.refuse = true;
    type(field, 'one more');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(sessions.target()).toBe('session-1');
  });

  it('sends on ⌘ Enter only when the device asks for it, and Enter then adds a line', () => {
    TestBed.inject(Preferences).sendShortcut.set('mod-enter');
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    type(field, 'hello');
    const plain = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    field.dispatchEvent(plain);
    expect(facade.sent).toEqual([]);
    expect(plain.defaultPrevented).toBe(true);
    expect(field.textContent).toBe('hello\n');
    expect(field.lastChild).toBe(field.querySelector('br[data-draft-end]'));
    expect(draftText(field)).toBe('hello');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }));
    expect(facade.sent).toEqual(['hello']);
    TestBed.inject(Preferences).sendShortcut.set('enter');
  });

  it('keeps the draft when the golem cannot take the message yet', () => {
    facade.refuse = true;
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    type(field, 'later');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(facade.sent).toEqual([]);
    expect(draftText(field)).toBe('later');
  });

  it('ignores blank text and names no bot when none is open', () => {
    facade.selectedBotId.set(null);
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    expect(field.getAttribute('data-placeholder')).toBe('Message');
    type(field, '   ');
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    expect(facade.sent).toEqual([]);
  });

  it('says in the placeholder that the server is offline', () => {
    facade.offline.set(true);
    const fixture = TestBed.createComponent(ChatComposer);
    fixture.detectChanges();
    const field = editorOf(fixture.nativeElement);
    expect(field.getAttribute('data-placeholder')).toBe(
      'The server is offline; your message will go out when it reconnects',
    );
  });

  describe('tags', () => {
    const board = (id: string, title: string): BoardSummary => ({
      id,
      name: title,
      description: '',
      autoRun: false,
      defaultGolemId: null,
      scope: 'personal',
      color: null,
      manualGolemIds: [],
      golemIds: [],
      channelId: null,
      createdAt: '2026-11-26T10:00:00.000Z',
      updatedAt: '2026-11-26T10:00:00.000Z',
      counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
      blockedCount: 0,
    });

    function typeAt(field: HTMLElement, text: string): void {
      field.textContent = text;
      caretAtEnd(field);
      field.dispatchEvent(new Event('input'));
    }

    function options(host: HTMLElement): string[] {
      return [...host.querySelectorAll('[role="option"]')].map(
        (option) => option.textContent?.trim() ?? '',
      );
    }

    it('suggests the other bots after @ and inserts the picked one with Enter, not sending', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      const field = editorOf(host);
      typeAt(field, 'ask @');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Docteur Golem', 'Dora', 'Dora Deux']);
      expect(field.getAttribute('aria-controls')).toBe('composer-tags');
      typeAt(field, 'ask @do');
      fixture.detectChanges();
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      fixture.detectChanges();
      expect(field.getAttribute('aria-activedescendant')).toContain('-1');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();
      expect(facade.sent).toEqual([]);
      expect(draftText(field)).toBe('ask @Docteur Golem ');
      expect(tagNames(field)).toEqual(['Docteur Golem']);
      expect(options(host)).toEqual([]);
    });

    it('still offers every golem after @ while a focus narrows the sidebar (ADR 0202)', () => {
      TestBed.inject(ProjectFocusState).set(focusOnScope('work'));
      boards.set([{ ...board('b1', 'CRM'), scope: 'work', golemIds: [] }]);
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      typeAt(editorOf(host), 'ask @');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Docteur Golem', 'Dora', 'Dora Deux', 'Board: CRM']);
    });

    it('suggests the boards and sketches after @, and puts a picked board in as its tag', () => {
      boards.set([board('b1', 'Shop'), board('b2', 'Blog')]);
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      const field = editorOf(host);

      typeAt(field, 'review @');
      fixture.detectChanges();
      expect(options(host)).toEqual([
        'Docteur Golem',
        'Dora',
        'Dora Deux',
        'Board: Shop',
        'Board: Blog',
      ]);
      expect(host.querySelector('[role="listbox"]')?.getAttribute('aria-label')).toBe(
        'Agents and boards to tag',
      );
      typeAt(field, 'review @bo');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Board: Shop', 'Board: Blog']);
      typeAt(field, 'review @board/blog');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Board: Blog']);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();

      expect(facade.sent).toEqual([]);
      expect(draftText(field)).toBe('review @board/Blog ');
      expect(options(host)).toEqual([]);
    });

    it('suggests the sketches after @sk and puts the picked one in as its tag, in words', () => {
      const page = (id: string, title: string): SketchSummary => ({
        id,
        title,
        boardId: null,
        boardName: null,
        cardId: null,
        cardTitle: null,
        screenshotId: null,
        mode: null,
        golemId: null,
        diagram: '',
        diagramStatus: null,
        diagramError: null,
        createdAt: '2026-11-26T10:00:00.000Z',
        updatedAt: '2026-11-26T10:00:00.000Z',
      });
      sketches.set([page('s1', 'Checkout flow'), page('s2', 'Payment states')]);
      boards.set([board('b1', 'Shop'), board('b2', 'Blog')]);
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      const field = editorOf(host);

      typeAt(field, 'look at');
      expect(sketchReads).toBe(0);
      typeAt(field, 'look at @');
      fixture.detectChanges();
      expect(sketchReads).toBe(1);
      expect(options(host)).toEqual([
        'Docteur Golem',
        'Dora',
        'Dora Deux',
        'Board: Shop',
        'Board: Blog',
        'Sketch: Checkout flow',
        'Sketch: Payment states',
      ]);
      typeAt(field, 'look at @Do');
      fixture.detectChanges();
      typeAt(field, 'look at @');
      fixture.detectChanges();
      expect(sketchReads).toBe(1);
      typeAt(field, 'look at @sk');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Sketch: Checkout flow', 'Sketch: Payment states']);
      typeAt(field, 'look at @sketch/pay');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Sketch: Payment states']);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();

      expect(facade.sent).toEqual([]);
      expect(draftText(field)).toBe('look at @sketch/Payment states ');
      expect(tagNames(field)).toEqual([]);
      expect(options(host)).toEqual([]);
    });

    it('finds a golem by any word of its name, in any order, the best match first', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      const field = editorOf(host);
      typeAt(field, 'ask @deux');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Dora Deux']);
      typeAt(field, 'ask @golem doc');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Docteur Golem']);
      typeAt(field, 'ask @GÔLEM');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Docteur Golem']);
      typeAt(field, 'ask @d');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Docteur Golem', 'Dora', 'Dora Deux']);
      typeAt(field, 'ask @deux');
      fixture.detectChanges();
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();
      expect(draftText(field)).toBe('ask @Dora Deux ');
      expect(tagNames(field)).toEqual(['Dora Deux']);
    });

    it('matches a name with spaces, picks with a click, and closes on Escape', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      const field = editorOf(host);
      typeAt(field, '@docteur g');
      fixture.detectChanges();
      expect(options(host)).toEqual(['Docteur Golem']);
      (host.querySelector('[role="option"]') as HTMLElement).dispatchEvent(
        new MouseEvent('mousedown'),
      );
      fixture.detectChanges();
      expect(draftText(field)).toBe('@Docteur Golem ');
      typeAt(field, 'hi @');
      fixture.detectChanges();
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      fixture.detectChanges();
      expect(options(host)).toEqual([]);
      typeAt(field, 'hi @');
      fixture.detectChanges();
      field.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(options(host)).toEqual([]);
      expect(field.getAttribute('aria-controls')).toBeNull();
      typeAt(field, 'hi @docteur g');
      caret(field.firstChild as Text, 1);
      field.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft' }));
      fixture.detectChanges();
      expect(options(host)).toEqual([]);
      typeAt(field, 'hi @docteur g');
      caretAtEnd(field);
      field.dispatchEvent(new KeyboardEvent('keyup', { key: 'End' }));
      fixture.detectChanges();
      expect(options(host)).toEqual(['Docteur Golem']);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
      expect(draftText(field)).toBe('hi @docteur g');
      typeAt(field, 'hi @');
      caretAtEnd(field);
      field.dispatchEvent(new KeyboardEvent('keyup', { key: 'End' }));
      fixture.detectChanges();
      expect(options(host)).toEqual(['Docteur Golem', 'Dora', 'Dora Deux']);
      typeAt(field, 'mail me@d');
      fixture.detectChanges();
      expect(options(host)).toEqual([]);
    });

    it('keeps the choice in view when the list shrinks under it', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      const field = editorOf(host);
      typeAt(field, 'hi @');
      fixture.detectChanges();
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
      fixture.detectChanges();
      expect(field.getAttribute('aria-activedescendant')).toBe('composer-tags-2');
      facade.bots.set(facade.bots().slice(0, 3));
      fixture.detectChanges();
      expect(field.getAttribute('aria-activedescendant')).toBe('composer-tags-1');
      const selected = host.querySelectorAll('[role="option"][aria-selected="true"]');
      expect(selected).toHaveLength(1);
      expect(selected[0]?.textContent?.trim()).toBe('Dora');
    });

    it('turns a golem name typed whole into the same card the chat shows', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'ask @Docteur Golem ');
      fixture.detectChanges();
      expect(tagNames(field)).toEqual(['Docteur Golem']);
      expect(draftText(field)).toBe('ask @Docteur Golem ');
      expect(field.querySelector('.golem-tag fauve-bot-avatar svg')).not.toBeNull();
      expect(field.querySelector('.golem-tag')?.getAttribute('contenteditable')).toBe('false');
      expect(
        (field.querySelector('.golem-tag') as HTMLElement).style.getPropertyValue('--bot-edge'),
      ).not.toBe('');
    });

    it('leaves a name alone while it could still grow into a longer one', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'ask @Dora ');
      fixture.detectChanges();
      expect(tagNames(field)).toEqual([]);
      typeAt(field, 'ask @Dora x');
      fixture.detectChanges();
      expect(tagNames(field)).toEqual(['Dora']);
      expect(draftText(field)).toBe('ask @Dora x');
      const after = field.lastChild as Text;
      expect(after.data).toBe(' x');
      expect(document.getSelection()?.anchorNode).toBe(after);
      expect(document.getSelection()?.anchorOffset).toBe(2);
    });

    it('takes a whole card on Backspace, not one letter of its name', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'ask @Docteur Golem ');
      fixture.detectChanges();
      const chip = field.querySelector('.golem-tag') as HTMLElement;
      const space = chip.nextSibling as Text;
      caret(space, 1);
      expect(beforeInput(field, 'deleteContentBackward')).toBe(false);
      space.remove();
      caret(field, 2);
      expect(beforeInput(field, 'deleteContentBackward')).toBe(true);
      fixture.detectChanges();
      expect(tagNames(field)).toEqual([]);
      expect(draftText(field)).toBe('ask');
    });

    it('takes the card whole and leaves no stone behind', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'ask @Docteur Golem ');
      fixture.detectChanges();
      expect(field.querySelector('.golem-tag fauve-bot-avatar svg')).not.toBeNull();
      const chip = field.querySelector('.golem-tag') as HTMLElement;
      const space = chip.nextSibling as Text;
      caret(space, 1);
      space.remove();
      caret(field, 2);
      beforeInput(field, 'deleteContentBackward');
      fixture.detectChanges();
      expect(tagNames(field)).toEqual([]);
    });

    it('takes a card on Delete in front of it too', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'ask @Docteur Golem ');
      fixture.detectChanges();
      const chip = field.querySelector('.golem-tag') as HTMLElement;
      caret(chip.previousSibling as Text, 4);
      expect(beforeInput(field, 'deleteContentForward')).toBe(true);
      expect(tagNames(field)).toEqual([]);
      expect(draftText(field)).toBe('ask ');
    });

    describe('the caret beside a card', () => {
      function cardLast(): { field: HTMLElement; chip: HTMLElement; holder: Text } {
        const fixture = TestBed.createComponent(ChatComposer);
        fixture.detectChanges();
        const field = editorOf(fixture.nativeElement);
        typeAt(field, 'ask @Docteur Golem ');
        fixture.detectChanges();
        const chip = field.querySelector('.golem-tag') as HTMLElement;
        const space = chip.nextSibling as Text;
        space.data = '';
        caret(space, 0);
        field.dispatchEvent(new Event('input'));
        return { field, chip, holder: chip.nextSibling as Text };
      }

      function arrow(field: HTMLElement, key: string, init: KeyboardEventInit = {}): boolean {
        const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
        field.dispatchEvent(event);
        return event.defaultPrevented;
      }

      function copy(field: HTMLElement, type: 'copy' | 'cut'): { event: Event; text: string[] } {
        const text: string[] = [];
        const event = new Event(type, { cancelable: true });
        Object.defineProperty(event, 'clipboardData', {
          value: { setData: (_format: string, value: string) => text.push(value) },
        });
        field.dispatchEvent(event);
        return { event, text };
      }

      it('holds the caret in text after a card that ends its line', () => {
        const { field, holder } = cardLast();
        expect(holder.data).toBe(caretHolder);
        expect(document.getSelection()?.focusNode).toBe(holder);
        expect(document.getSelection()?.focusOffset).toBe(1);
        expect(draftText(field)).toBe('ask @Docteur Golem');
      });

      it('crosses the card in one press of Left, then of Right', () => {
        const { field, chip, holder } = cardLast();
        expect(arrow(field, 'ArrowLeft')).toBe(true);
        expect(document.getSelection()?.focusNode).toBe(chip.previousSibling);
        expect(document.getSelection()?.focusOffset).toBe(4);
        expect(arrow(field, 'ArrowRight')).toBe(true);
        expect(document.getSelection()?.focusNode).toBe(holder);
        expect(document.getSelection()?.focusOffset).toBe(1);
      });

      it('leaves an arrow with no card next to it, and a word move, to the browser', () => {
        const { field, chip } = cardLast();
        expect(arrow(field, 'ArrowRight')).toBe(false);
        expect(arrow(field, 'ArrowLeft', { altKey: true })).toBe(false);
        caret(chip.previousSibling as Text, 2);
        expect(arrow(field, 'ArrowLeft')).toBe(false);
        expect(arrow(field, 'ArrowRight')).toBe(false);
      });

      it('takes the card on Backspace from behind its holder', () => {
        const { field } = cardLast();
        expect(beforeInput(field, 'deleteContentBackward')).toBe(true);
        expect(tagNames(field)).toEqual([]);
        expect(draftText(field)).toBe('ask');
        expect(field.textContent).not.toContain(caretHolder);
      });

      it('moves a caret the browser left right beside the card into the holder', () => {
        const { field, holder } = cardLast();
        caret(field, 2);
        document.dispatchEvent(new Event('selectionchange'));
        expect(document.getSelection()?.focusNode).toBe(holder);
        expect(document.getSelection()?.focusOffset).toBe(1);
      });

      it('copies and cuts the words without the holder', () => {
        const { field } = cardLast();
        document.getSelection()?.selectAllChildren(field);
        const copied = copy(field, 'copy');
        expect(copied.event.defaultPrevented).toBe(true);
        expect(copied.text).toHaveLength(1);
        expect(copied.text[0]).toContain('ask ');
        expect(copied.text[0]).toContain('Docteur Golem');
        expect(copied.text[0]).not.toContain(caretHolder);
        expect(draftText(field)).toBe('ask @Docteur Golem');
        const cut = copy(field, 'cut');
        expect(cut.event.defaultPrevented).toBe(true);
        expect(cut.text[0]).not.toContain(caretHolder);
        expect(draftText(field)).toBe('');
        expect(field.hasAttribute('data-empty')).toBe(true);
      });

      it('leaves a copy or a cut of words alone to the browser, so its undo still works', () => {
        const { field, chip } = cardLast();
        const words = chip.previousSibling as Text;
        const range = document.createRange();
        range.setStart(words, 0);
        range.setEnd(words, 3);
        document.getSelection()?.removeAllRanges();
        document.getSelection()?.addRange(range);
        const cut = copy(field, 'cut');
        expect(cut.event.defaultPrevented).toBe(false);
        expect(cut.text).toEqual([]);
        expect(draftText(field)).toBe('ask @Docteur Golem');
        expect(copy(field, 'copy').event.defaultPrevented).toBe(false);
      });

      it('waits for an input method to finish before it settles the field', () => {
        const fixture = TestBed.createComponent(ChatComposer);
        fixture.detectChanges();
        const field = editorOf(fixture.nativeElement);
        typeAt(field, 'ask @Docteur Golem ');
        fixture.detectChanges();
        const chip = field.querySelector('.golem-tag') as HTMLElement;
        const space = chip.nextSibling as Text;
        field.dispatchEvent(new CompositionEvent('compositionstart'));
        space.data = '';
        caret(space, 0);
        field.dispatchEvent(new Event('input'));
        expect(space.data).toBe('');
        caret(field, 2);
        document.dispatchEvent(new Event('selectionchange'));
        expect(document.getSelection()?.focusNode).toBe(field);
        expect(document.getSelection()?.focusOffset).toBe(2);
        field.dispatchEvent(new CompositionEvent('compositionend'));
        const holder = chip.nextSibling as Text;
        expect(holder.data).toBe(caretHolder);
        expect(document.getSelection()?.focusNode).toBe(holder);
        expect(document.getSelection()?.focusOffset).toBe(1);
      });

      it('crosses the card the other way in a right-to-left field', () => {
        const { field, chip, holder } = cardLast();
        field.style.direction = 'rtl';
        expect(arrow(field, 'ArrowLeft')).toBe(false);
        expect(arrow(field, 'ArrowRight')).toBe(true);
        expect(document.getSelection()?.focusNode).toBe(chip.previousSibling);
        expect(arrow(field, 'ArrowLeft')).toBe(true);
        expect(document.getSelection()?.focusNode).toBe(holder);
      });

      it('cuts the whole card when the selection ends inside its name', () => {
        const { field, chip } = cardLast();
        const name = chip.querySelector('.golem-tag-name')?.firstChild as Text;
        document.getSelection()?.setBaseAndExtent(chip.previousSibling as Text, 2, name, 3);
        const cut = copy(field, 'cut');
        expect(cut.event.defaultPrevented).toBe(true);
        expect(cut.text).toHaveLength(1);
        expect(cut.text[0]).toContain('Docteur Golem');
        expect(tagNames(field)).toEqual([]);
        expect(draftText(field)).toBe('as');
      });

      it('leaves a copy with nothing selected to the browser', () => {
        const { field } = cardLast();
        const copied = copy(field, 'copy');
        expect(copied.event.defaultPrevented).toBe(false);
        expect(copied.text).toEqual([]);
      });
    });

    it('keeps the draft plain when text is pasted', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'ask ');
      expect(paste(field, 'me <b>too</b>').defaultPrevented).toBe(true);
      expect(draftText(field)).toBe('ask me <b>too</b>');
    });

    it('never lets a paste put its markup in the field, even with no plain text', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'ask ');
      const event = paste(field, '', '<b>hi</b><span data-tag="Bug Fixer">x</span>');
      expect(event.defaultPrevented).toBe(true);
      expect(draftText(field)).toBe('ask ');
      expect(field.querySelector('b')).toBeNull();
      expect(field.querySelector('[data-tag]')).toBeNull();
    });

    it('refuses the paste the browser would insert on its own', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      expect(beforeInput(field, 'insertFromPaste')).toBe(true);
      expect(beforeInput(field, 'insertFromDrop')).toBe(true);
    });

    it('cuts a paste to the room left before the cap', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'x'.repeat(10));
      paste(field, 'y'.repeat(messageMaxLength));
      expect(draftText(field)).toHaveLength(messageMaxLength);
      expect(draftText(field).startsWith('x'.repeat(10))).toBe(true);
    });

    it('refuses a paste or a typed character that would go past the cap', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'x'.repeat(messageMaxLength));
      expect(beforeInput(field, 'insertText', 'x')).toBe(true);
      paste(field, 'y');
      expect(draftText(field)).toHaveLength(messageMaxLength);
    });

    it('replaces the selected words when words are pasted over them', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      typeAt(field, 'keep me');
      const text = field.firstChild as Text;
      const range = document.createRange();
      range.setStart(text, 5);
      range.setEnd(text, 7);
      const selection = document.getSelection() as Selection;
      selection.removeAllRanges();
      selection.addRange(range);
      paste(field, 'you');
      expect(draftText(field)).toBe('keep you');
    });
  });

  describe('photos', () => {
    function stubPointer(coarse: boolean): void {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: coarse && query === '(pointer: coarse)',
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
    }

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    function compose() {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      const button = host.querySelector('.photo-button') as HTMLButtonElement;
      const library = host.querySelector(
        'input[type="file"][accept="image/*"]:not([capture])',
      ) as HTMLInputElement;
      const camera = host.querySelector('input[type="file"][capture]') as HTMLInputElement;
      return { fixture, host, button, library, camera };
    }

    it('offers the library and any file on a computer, which has no camera to offer', () => {
      stubPointer(false);
      const { fixture, host, button, library } = compose();
      expect(button.getAttribute('aria-label')).toBe('Attach a photo or a file');
      expect(button.getAttribute('aria-expanded')).toBe('false');
      button.click();
      fixture.detectChanges();
      expect(button.getAttribute('aria-expanded')).toBe('true');
      const items = [...host.querySelectorAll<HTMLButtonElement>('#photo-choices button')];
      expect(items.map((item) => item.textContent?.trim())).toEqual([
        'Choose a photo',
        'Choose a file',
      ]);
      const opened = vi.spyOn(library, 'click');
      items[0]?.click();
      fixture.detectChanges();
      expect(opened).toHaveBeenCalledTimes(1);
      expect(host.querySelector('#photo-choices')).toBeNull();
      expect(library.accept).toBe('image/*');
    });

    it('offers the camera, the library, and any file on a touch screen', () => {
      stubPointer(true);
      const { fixture, host, button, library, camera } = compose();
      expect(camera.accept).toBe('image/*');
      expect(camera.getAttribute('capture')).toBe('environment');
      button.click();
      fixture.detectChanges();
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(button.getAttribute('aria-controls')).toBe('photo-choices');
      const items = [...host.querySelectorAll<HTMLButtonElement>('#photo-choices button')];
      expect(items.map((item) => item.textContent?.trim())).toEqual([
        'Take a photo',
        'Choose a photo',
        'Choose a file',
      ]);
      const shot = vi.spyOn(camera, 'click');
      items[0].click();
      fixture.detectChanges();
      expect(shot).toHaveBeenCalledTimes(1);
      expect(host.querySelector('#photo-choices')).toBeNull();
      button.click();
      fixture.detectChanges();
      const picked = vi.spyOn(library, 'click');
      (
        host.querySelectorAll<HTMLButtonElement>('#photo-choices button')[1] as HTMLButtonElement
      ).click();
      expect(picked).toHaveBeenCalledTimes(1);
    });

    it('closes the menu on Escape, giving the focus back, and on a tap elsewhere', () => {
      stubPointer(true);
      const { fixture, host, button } = compose();
      button.click();
      fixture.detectChanges();
      host
        .querySelector('#photo-choices button')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(host.querySelector('#photo-choices')).toBeNull();
      expect(document.activeElement).toBe(button);
      button.click();
      fixture.detectChanges();
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      fixture.detectChanges();
      expect(host.querySelector('#photo-choices')).toBeNull();
    });

    it('closes the choices when the focus leaves them, not when it moves inside', () => {
      stubPointer(true);
      const { fixture, host, button } = compose();
      button.click();
      fixture.detectChanges();
      const box = host.querySelector('.photo') as HTMLElement;
      const inside = host.querySelector('#photo-choices button') as HTMLButtonElement;
      box.dispatchEvent(new FocusEvent('focusout', { relatedTarget: inside }));
      fixture.detectChanges();
      expect(host.querySelector('#photo-choices')).not.toBeNull();
      const field = host.querySelector('[role="textbox"]') as HTMLElement;
      box.dispatchEvent(new FocusEvent('focusout', { relatedTarget: field }));
      fixture.detectChanges();
      expect(host.querySelector('#photo-choices')).toBeNull();
    });

    it('clears the chosen file, so the same photo can be chosen again', async () => {
      stubPointer(false);
      const { fixture, library } = compose();
      const file = new File(['%PDF-1.7'], 'notes.pdf', { type: 'application/pdf' });
      Object.defineProperty(library, 'files', { value: [file], configurable: true });
      let cleared = false;
      Object.defineProperty(library, 'value', {
        configurable: true,
        get: () => '',
        set: (value: string) => {
          cleared = value === '';
        },
      });
      library.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      expect(cleared).toBe(true);
    });

    it('holds Send while a photo is drawn, and its picture never lands on a later message', async () => {
      stubPointer(false);
      let finish: (bitmap: unknown) => void = () => undefined;
      vi.stubGlobal('createImageBitmap', () => new Promise((resolve) => (finish = resolve)));
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        drawImage: () => undefined,
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
        'data:image/png;base64,AAAA',
      );
      const { fixture, host, library } = compose();
      const file = new File(['png'], 'IMG_0001.png', { type: 'image/png' });
      Object.defineProperty(library, 'files', { value: [file], configurable: true });
      library.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(host.querySelector('.image-reading')?.textContent).toBe('Preparing the photo…');
      const send = host.querySelector('.send') as HTMLButtonElement;
      expect(send.disabled).toBe(true);
      const field = host.querySelector('[role="textbox"]') as HTMLElement;
      type(field, 'look');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(facade.sent).toEqual([]);
      (fixture.componentInstance as unknown as { clearDraft(): void }).clearDraft();
      finish({ width: 1, height: 1, close: () => undefined });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(host.querySelector('.image-preview')).toBeNull();
      expect(host.querySelector('.image-error')).toBeNull();
      expect(host.querySelector('.send')).toBeNull();
    });

    it('refuses a chosen file that is not a picture', async () => {
      stubPointer(false);
      const { fixture, host, library } = compose();
      const file = new File(['%PDF-1.7'], 'notes.pdf', { type: 'application/pdf' });
      Object.defineProperty(library, 'files', { value: [file], configurable: true });
      library.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(host.querySelector('.image-error')?.textContent).toBe('Choose a picture to send.');
      expect(host.querySelector('.image-preview')).toBeNull();
    });

    it('refuses a too-large pick beside a photo still being drawn, which still holds Send', async () => {
      stubPointer(false);
      vi.stubGlobal('createImageBitmap', () => new Promise(() => undefined));
      const { fixture, host, library } = compose();
      const pick = (file: File) => {
        Object.defineProperty(library, 'files', { value: [file], configurable: true });
        library.dispatchEvent(new Event('change'));
        fixture.detectChanges();
      };
      pick(new File(['png'], 'IMG_0001.png', { type: 'image/png' }));
      const send = host.querySelector('.send') as HTMLButtonElement;
      expect(send.disabled).toBe(true);
      const huge = new File(['x'], 'huge.png', { type: 'image/png' });
      Object.defineProperty(huge, 'size', { value: 41 * 1024 * 1024 });
      pick(huge);
      fixture.detectChanges();
      expect(send.disabled).toBe(true);
      expect(host.querySelector('.image-error')?.textContent).toBe(
        'That image is too large to send.',
      );
    });

    it('refuses a picture too large to decode safely', async () => {
      stubPointer(false);
      const { fixture, host, library } = compose();
      const file = new File(['x'], 'huge.png', { type: 'image/png' });
      Object.defineProperty(file, 'size', { value: 41 * 1024 * 1024 });
      Object.defineProperty(library, 'files', { value: [file], configurable: true });
      library.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(host.querySelector('.image-error')?.textContent).toBe(
        'That image is too large to send.',
      );
    });
  });

  describe('files (ADR 0163)', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    function compose() {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      const files = host.querySelector('input[type="file"]:not([accept])') as HTMLInputElement;
      const form = host.querySelector('form') as HTMLFormElement;
      return { fixture, host, files, form, composer: fixture.componentInstance as ChatComposer };
    }

    async function pick(
      fixture: ComponentFixture<ChatComposer>,
      input: HTMLInputElement,
      file: File,
    ) {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
    }

    function chip(host: HTMLElement): string[] {
      return [...host.querySelectorAll('.file-chip span')].map((span) => span.textContent ?? '');
    }

    const pdf = () => new File(['%PDF-1.7'], 'notes.pdf', { type: 'application/pdf' });

    it('restores ready files only for the golem they were picked for', async () => {
      const { fixture, host, files, composer } = compose();
      await pick(fixture, files, pdf());
      facade.selectedBotId.set('b2');
      fixture.detectChanges();
      expect(chip(host)).toEqual([]);
      type(editorOf(host), 'no file here');
      composer.send(new Event('submit'));
      expect(facade.files).toEqual([undefined]);
      facade.selectedBotId.set('b1');
      fixture.detectChanges();
      expect(chip(host)).toContain('notes.pdf');
      composer.send(new Event('submit'));
      expect(facade.files[1]?.[0]?.name).toBe('notes.pdf');
      expect(TestBed.inject(ComposerDraftsFacade).pending()).toBe(false);
    });

    it('does not let a file batch finish in another chat', async () => {
      const { fixture, files, composer } = compose();
      const first = pdf(),
        second = pdf();
      const later = vi.spyOn(second, 'arrayBuffer');
      Object.defineProperty(files, 'files', { value: [first, second] });
      files.dispatchEvent(new Event('change'));
      expect(composer.reading()).toBe(true);
      facade.selectedBotId.set('b2');
      fixture.detectChanges();
      expect(composer.reading()).toBe(false);
      await fixture.whenStable();
      expect(composer.attachments()).toEqual([]);
      expect(later).not.toHaveBeenCalled();
    });

    it('opens the file picker from Choose a file, with no type filter', () => {
      const { fixture, host, files } = compose();
      (host.querySelector('.photo-button') as HTMLButtonElement).click();
      fixture.detectChanges();
      const opened = vi.spyOn(files, 'click');
      const choices = [...host.querySelectorAll<HTMLButtonElement>('#photo-choices button')];
      choices.find((choice) => choice.textContent?.trim() === 'Choose a file')?.click();
      expect(opened).toHaveBeenCalledTimes(1);
      expect(files.hasAttribute('accept')).toBe(false);
    });

    it('shows a picked file as a chip and sends it alone as File', async () => {
      const { fixture, host, files } = compose();
      await pick(fixture, files, pdf());
      expect(chip(host)).toEqual(['FILE', 'notes.pdf', '8 B']);
      expect(host.querySelector('.image-preview')).toBeNull();
      (host.querySelector('.send') as HTMLButtonElement).click();
      expect(facade.sent).toEqual(['File']);
      expect(facade.images).toEqual([undefined]);
      expect(facade.files).toEqual([
        [{ name: 'notes.pdf', mimeType: 'application/pdf', dataBase64: btoa('%PDF-1.7') }],
      ]);
      fixture.detectChanges();
      expect(host.querySelector('.file-chip')).toBeNull();
    });

    it('sends the words typed with a file', async () => {
      const { fixture, host, files } = compose();
      await pick(fixture, files, new File(['a,b'], 'data.csv', { type: '' }));
      type(editorOf(host), 'sum the rows');
      (host.querySelector('.send') as HTMLButtonElement).click();
      expect(facade.sent).toEqual(['sum the rows']);
      expect(facade.files[0]?.[0]?.mimeType).toBe('application/octet-stream');
    });

    it('removes the chip with its button, so nothing is sent', async () => {
      const { fixture, host, files, form } = compose();
      await pick(fixture, files, pdf());
      (host.querySelector('.file-chip button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(host.querySelector('.file-chip')).toBeNull();
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      expect(facade.sent).toEqual([]);
    });

    it('attaches a file dropped anywhere on the composer', async () => {
      const { fixture, host, form } = compose();
      const over = new Event('dragover', { cancelable: true, bubbles: true });
      Object.defineProperty(over, 'dataTransfer', { value: { types: ['Files'] } });
      form.dispatchEvent(over);
      expect(over.defaultPrevented).toBe(true);
      const drop = new Event('drop', { cancelable: true, bubbles: true });
      Object.defineProperty(drop, 'dataTransfer', {
        value: { files: [pdf()], getData: () => '' },
      });
      (host.querySelector('.photo-button') as HTMLElement).dispatchEvent(drop);
      expect(drop.defaultPrevented).toBe(true);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(chip(host)).toEqual(['FILE', 'notes.pdf', '8 B']);
    });

    it('still drops text into the field as plain words', () => {
      const { fixture, host } = compose();
      const field = editorOf(host);
      caretAtEnd(field);
      const drop = new Event('drop', { cancelable: true, bubbles: true });
      Object.defineProperty(drop, 'dataTransfer', {
        value: { files: [], getData: (kind: string) => (kind === 'text/plain' ? 'hello' : '') },
      });
      field.dispatchEvent(drop);
      fixture.detectChanges();
      expect(draftText(field)).toBe('hello');
      expect(host.querySelector('.file-chip')).toBeNull();
    });

    it('attaches a pasted file that is not a picture', async () => {
      const { fixture, host } = compose();
      const field = editorOf(host);
      const event = new Event('paste', { cancelable: true });
      const file = pdf();
      Object.defineProperty(event, 'clipboardData', {
        value: {
          items: [{ kind: 'file', type: file.type, getAsFile: () => file }],
          getData: (kind: string) => (kind === 'text/plain' ? 'notes.pdf' : ''),
        },
      });
      field.dispatchEvent(event);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(chip(host)).toEqual(['FILE', 'notes.pdf', '8 B']);
      expect(draftText(field)).toBe('');
    });

    it('refuses a file over 50 MB or an empty one, and adds a file beside a photo', async () => {
      const { fixture, host, files, composer } = compose();
      const huge = pdf();
      Object.defineProperty(huge, 'size', { value: 51 * 1024 * 1024 });
      await pick(fixture, files, huge);
      expect(host.querySelector('.image-error')?.textContent).toBe(
        'That file is too large to send. Files go up to 50 MB.',
      );
      expect(host.querySelector('.file-chip')).toBeNull();
      await pick(fixture, files, new File([], 'empty.txt', { type: 'text/plain' }));
      expect(host.querySelector('.image-error')?.textContent).toBe('That file is empty.');
      composer.attachments.set([
        {
          id: 100,
          kind: 'image',
          name: 'image.png',
          mimeType: 'image/png',
          dataBase64: 'AAAA',
          size: 3,
          preview: 'data:image/png;base64,AAAA',
        },
      ]);
      await pick(fixture, files, pdf());
      expect(host.querySelectorAll('.image-preview')).toHaveLength(1);
      expect(chip(host)).toEqual(['FILE', 'notes.pdf']);
      expect(host.querySelector('.file-chip-name')?.getAttribute('title')).toBe('notes.pdf, 8 B');
    });

    it('keeps the file when the facade refuses it, as a busy golem does', async () => {
      const { fixture, host, files } = compose();
      await pick(fixture, files, pdf());
      facade.refuse = true;
      (host.querySelector('.send') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(chip(host)).toEqual(['FILE', 'notes.pdf', '8 B']);
    });

    it('holds a reload while a file waits to be sent', async () => {
      const { fixture, files } = compose();
      const guard = TestBed.inject(ReloadGuard);
      await pick(fixture, files, pdf());
      TestBed.tick();
      expect(guard.busy()).toBe(true);
    });
  });

  describe('several photos and files in one message (ADR 0225)', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    function stubDrawing(): void {
      vi.stubGlobal('createImageBitmap', async () => ({
        width: 10,
        height: 10,
        close: () => undefined,
      }));
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        drawImage: () => undefined,
      } as unknown as CanvasRenderingContext2D);
      let drawn = 0;
      vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => {
        drawn += 1;
        return `data:image/png;base64,${btoa(`png${drawn}`.padEnd(6, '!'))}`;
      });
    }

    function compose() {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      return { fixture, host, composer: fixture.componentInstance as ChatComposer };
    }

    async function pasteFiles(fixture: ComponentFixture<ChatComposer>, files: File[]) {
      const event = new Event('paste', { cancelable: true });
      Object.defineProperty(event, 'clipboardData', {
        value: {
          items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
          getData: () => '',
        },
      });
      editorOf(fixture.nativeElement).dispatchEvent(event);
      await fixture.whenStable();
      fixture.detectChanges();
    }

    const screenshot = () => new File(['png'], 'image.png', { type: 'image/png' });
    const pdf = () => new File(['%PDF-1.7'], 'notes.pdf', { type: 'application/pdf' });
    const previews = (host: HTMLElement) =>
      [...host.querySelectorAll<HTMLImageElement>('.image-preview img')].map((img) => img.src);

    it('keeps both of two pasted screenshots, each with its own preview, and sends both', async () => {
      stubDrawing();
      const { fixture, host } = compose();
      await pasteFiles(fixture, [screenshot()]);
      await pasteFiles(fixture, [screenshot()]);
      const shown = previews(host);
      expect(shown).toHaveLength(2);
      expect(new Set(shown).size).toBe(2);
      (host.querySelector('.send') as HTMLButtonElement).click();
      expect(facade.sent).toEqual(['Image']);
      expect(facade.images).toEqual([undefined]);
      expect(facade.files[0]?.map((file) => file.name)).toEqual(['image.png', 'image (2).png']);
      expect(facade.files[0]?.every((file) => file.mimeType === 'image/png')).toBe(true);
      fixture.detectChanges();
      expect(host.querySelector('.attachments')).toBeNull();
    });

    it('shows two pasted image.png as compact thumbnails, each with its own Remove', async () => {
      stubDrawing();
      const { fixture, host } = compose();
      await pasteFiles(fixture, [screenshot()]);
      const list = () => host.querySelector('.attachments');
      expect(list()?.classList.contains('compact')).toBe(false);
      expect(host.querySelector('.file-chip-size')).toBeNull();
      await pasteFiles(fixture, [screenshot()]);
      expect(list()?.classList.contains('compact')).toBe(true);
      expect(host.querySelectorAll('.attachments > li.image-preview')).toHaveLength(2);
      const removes = [...host.querySelectorAll<HTMLButtonElement>('.attachments button')];
      expect(removes.map((button) => button.getAttribute('aria-label'))).toEqual([
        'Remove image.png',
        'Remove image.png',
      ]);
      removes[0]?.click();
      fixture.detectChanges();
      expect(host.querySelectorAll('.attachments > li')).toHaveLength(1);
      expect(list()?.classList.contains('compact')).toBe(false);
    });

    it('drops the size from file chips when several wait, and keeps it for one file', async () => {
      stubDrawing();
      const { fixture, host } = compose();
      await pasteFiles(fixture, [pdf()]);
      expect(host.querySelector('.file-chip-size')).not.toBeNull();
      await pasteFiles(fixture, [screenshot()]);
      expect(host.querySelector('.file-chip-size')).toBeNull();
      expect(host.querySelector('.file-chip-name')?.getAttribute('title')).toMatch(/^notes\.pdf, /);
    });

    it('adds every file of one paste, pictures and others, in order', async () => {
      stubDrawing();
      const { fixture, host } = compose();
      await pasteFiles(fixture, [screenshot(), pdf(), screenshot()]);
      const items = [...host.querySelectorAll('.attachments > li')].map((item) =>
        item.classList.contains('file-chip') ? 'file' : 'image',
      );
      expect(items).toEqual(['image', 'file', 'image']);
      type(editorOf(host), 'compare');
      (host.querySelector('.send') as HTMLButtonElement).click();
      expect(facade.sent).toEqual(['compare']);
      expect(facade.files[0]?.map((file) => file.name)).toEqual([
        'image.png',
        'notes.pdf',
        'image (2).png',
      ]);
    });

    it('takes several picks at once from the file and photo pickers', async () => {
      stubDrawing();
      const { fixture, host } = compose();
      const [library, files] = [
        host.querySelector('input[type="file"][accept="image/*"]:not([capture])'),
        host.querySelector('input[type="file"]:not([accept])'),
      ] as HTMLInputElement[];
      expect(library?.multiple).toBe(true);
      expect(files?.multiple).toBe(true);
      Object.defineProperty(files, 'files', {
        value: [pdf(), new File(['a,b'], 'data.csv', { type: 'text/csv' })],
        configurable: true,
      });
      files?.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      Object.defineProperty(library, 'files', {
        value: [screenshot(), new File(['jpg'], 'IMG_0002.jpg', { type: 'image/jpeg' })],
        configurable: true,
      });
      library?.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect([...host.querySelectorAll('.file-chip-name')].map((name) => name.textContent)).toEqual(
        ['notes.pdf', 'data.csv'],
      );
      expect(previews(host)).toHaveLength(2);
      (host.querySelector('.send') as HTMLButtonElement).click();
      expect(facade.sent).toEqual(['File']);
      expect(facade.files[0]?.map((file) => file.name)).toEqual([
        'notes.pdf',
        'data.csv',
        'image.png',
        'IMG_0002.png',
      ]);
    });

    it('removes only the one whose button was pressed', async () => {
      stubDrawing();
      const { fixture, host } = compose();
      await pasteFiles(fixture, [screenshot(), pdf(), screenshot()]);
      const before = previews(host);
      const removes = [...host.querySelectorAll<HTMLButtonElement>('.attachments button')];
      expect(removes.map((button) => button.getAttribute('aria-label'))).toEqual([
        'Remove image.png',
        'Remove notes.pdf',
        'Remove image.png',
      ]);
      removes[0]?.click();
      fixture.detectChanges();
      expect(previews(host)).toEqual([before[1]]);
      expect(host.querySelectorAll('.file-chip')).toHaveLength(1);
      (host.querySelector('.send') as HTMLButtonElement).click();
      expect(facade.files[0]?.map((file) => file.name)).toEqual(['notes.pdf', 'image.png']);
    });

    it('sends one photo alone on the photo path, as before', async () => {
      stubDrawing();
      const { fixture, host } = compose();
      await pasteFiles(fixture, [screenshot()]);
      (host.querySelector('.send') as HTMLButtonElement).click();
      expect(facade.images).toEqual([btoa('png1'.padEnd(6, '!'))]);
      expect(facade.files).toEqual([undefined]);
    });

    it('stops at 10 and says why, keeping the 10', async () => {
      const { fixture, host } = compose();
      const many = Array.from(
        { length: 11 },
        (_, n) => new File([`row ${n}`], `part-${n}.txt`, { type: 'text/plain' }),
      );
      await pasteFiles(fixture, many);
      expect(host.querySelectorAll('.file-chip')).toHaveLength(10);
      expect(host.querySelector('.image-error')?.textContent).toBe(
        'A message carries at most 10 photos or files.',
      );
    });

    it('refuses a file that would take the message past 50 MB in all', async () => {
      const { fixture, host, composer } = compose();
      composer.attachments.set([
        {
          id: 100,
          kind: 'file',
          name: 'big.mov',
          mimeType: 'video/quicktime',
          dataBase64: 'AAAA',
          size: 30 * 1024 * 1024,
          preview: null,
        },
      ]);
      const more = new File(['x'], 'more.mov', { type: 'video/quicktime' });
      Object.defineProperty(more, 'size', { value: 25 * 1024 * 1024 });
      await pasteFiles(fixture, [more]);
      expect(host.querySelectorAll('.file-chip')).toHaveLength(1);
      expect(host.querySelector('.image-error')?.textContent).toBe(
        'The photos and files of one message go up to 50 MB in all.',
      );
    });
  });

  describe('the field of the golem just opened', () => {
    function stubScreen(screen: { coarse?: boolean; phone?: boolean }): void {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches:
          (screen.coarse === true && query === '(pointer: coarse)') ||
          (screen.phone === true && query === '(max-width: 700px)'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
    }

    async function open(): Promise<{
      fixture: ReturnType<typeof TestBed.createComponent<ChatComposer>>;
      field: HTMLElement;
    }> {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      await fixture.whenStable();
      return { fixture, field: editorOf(fixture.nativeElement) };
    }

    afterEach(() => {
      vi.unstubAllGlobals();
      document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
    });

    it('takes the caret on a computer, at first and on each change of golem', async () => {
      stubScreen({});
      const { fixture, field } = await open();
      expect(document.activeElement).toBe(field);
      field.blur();
      expect(document.activeElement).not.toBe(field);
      facade.selectedBotId.set('b2');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(document.activeElement).toBe(field);
    });

    it('leaves the keyboard down on a touch screen', async () => {
      stubScreen({ coarse: true });
      const { fixture, field } = await open();
      facade.selectedBotId.set('b2');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(document.activeElement).not.toBe(field);
    });

    it('leaves the keyboard down on a phone-sized screen', async () => {
      stubScreen({ phone: true });
      const { fixture, field } = await open();
      facade.selectedBotId.set('b2');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(document.activeElement).not.toBe(field);
    });

    it('leaves the focus to a dialog open over the chat', async () => {
      stubScreen({});
      const dialog = document.createElement('dialog');
      dialog.setAttribute('open', '');
      document.body.append(dialog);
      const { field } = await open();
      expect(document.activeElement).not.toBe(field);
    });

    it('takes no caret while no golem is open', async () => {
      stubScreen({});
      facade.selectedBotId.set(null);
      const { field } = await open();
      expect(document.activeElement).not.toBe(field);
    });
  });
  describe('dictated words', () => {
    function compose(text = '') {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      if (text) type(field, text);
      const dictate = (): void => {
        voice.begin(micOf(fixture).draft());
        fixture.detectChanges();
      };
      const speak = (words: string): void => {
        voice.say(words);
        fixture.detectChanges();
      };
      return { fixture, field, dictate, speak, composer: fixture.componentInstance };
    }

    const press = (field: HTMLElement, key: string): boolean =>
      field.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));

    afterEach(() => document.querySelectorAll('.elsewhere').forEach((node) => node.remove()));

    it('land in an empty field', () => {
      const { field, dictate, speak, composer } = compose();
      document.getSelection()?.removeAllRanges();
      dictate();
      speak('Hello there.');
      expect(draftText(field)).toBe('Hello there.');
      expect(field.hasAttribute('data-empty')).toBe(false);
      expect(composer.draftMessage()).toBe('Hello there.');
      speak('How are you?');
      expect(draftText(field)).toBe('Hello there. How are you?');
    });

    it('follow the draft with a space when the caret left the field', () => {
      const { field, dictate, speak } = compose('Buy milk.');
      document.getSelection()?.removeAllRanges();
      dictate();
      speak('And bread.');
      expect(draftText(field)).toBe('Buy milk. And bread.');
    });

    it('go where the caret was, one after the other', () => {
      const { field, dictate, speak } = compose('Call  today');
      caret(field.firstChild as Node, 5);
      dictate();
      speak('Dora');
      speak('and Jeff');
      expect(draftText(field)).toBe('Call Dora and Jeff today');
    });

    it('take the caret along, so typing goes on after them', () => {
      const { field, dictate, speak } = compose('Buy');
      field.focus();
      caretAtEnd(field);
      dictate();
      speak('milk.');
      expect(draftCaret(field)).toBe('Buy milk.'.length);
    });

    it('leave alone what the owner types meanwhile, half a word or a selection', () => {
      const { field, dictate, speak } = compose('Buy');
      field.focus();
      caretAtEnd(field);
      dictate();
      speak('milk.');
      const node = document.getSelection()!.focusNode as Text;
      node.insertData(node.length, ' And brea');
      caret(node, node.length);
      field.dispatchEvent(new Event('input'));
      speak('Two litres.');
      expect(draftText(field)).toBe('Buy milk. Two litres. And brea');
      expect(draftCaret(field)).toBe('Buy milk. Two litres. And brea'.length);
      document.getSelection()!.setBaseAndExtent(field.firstChild!, 0, field.firstChild!, 3);
      speak('Skimmed.');
      expect(draftText(field)).toBe('Buy milk. Two litres. Skimmed. And brea');
      expect(document.getSelection()!.toString()).toBe('Buy');
    });

    it('leave the focus where the owner works', () => {
      const { field, dictate, speak } = compose('Buy');
      const search = document.createElement('input');
      search.className = 'elsewhere';
      document.body.append(search);
      dictate();
      search.focus();
      const focus = vi.spyOn(field, 'focus');
      speak('milk.');
      expect(draftText(field)).toBe('Buy milk.');
      expect(document.activeElement).toBe(search);
      expect(focus).not.toHaveBeenCalled();
    });

    it('wait for the end of a composition', () => {
      const { fixture, field, dictate, speak } = compose('Buy');
      dictate();
      field.dispatchEvent(new Event('compositionstart'));
      speak('milk.');
      expect(draftText(field)).toBe('Buy');
      field.dispatchEvent(new Event('compositionend'));
      fixture.detectChanges();
      expect(draftText(field)).toBe('Buy milk.');
    });

    it('follow what an undo brought back', () => {
      const { field, dictate, speak } = compose('Buy');
      caretAtEnd(field);
      dictate();
      speak('milk.');
      field.replaceChildren('Buy bread');
      speak('And milk.');
      expect(draftText(field)).toBe('Buy bread And milk.');
    });

    it('stop at the longest message the server takes', () => {
      const { field, dictate, speak } = compose('a'.repeat(messageMaxLength - 3));
      dictate();
      speak('many words');
      expect(draftText(field).length).toBe(messageMaxLength);
    });

    it('stay with the golem they were said to, and are there when it opens again', () => {
      const { fixture, field, dictate, speak } = compose('Buy');
      dictate();
      speak('milk.');
      facade.selectedBotId.set('b2');
      fixture.detectChanges();
      expect(voice.finish).toHaveBeenCalledTimes(1);
      voice.end('And bread.');
      fixture.detectChanges();
      expect(draftText(field)).toBe('');
      facade.selectedBotId.set('b1');
      fixture.detectChanges();
      expect(draftText(field)).toBe('Buy milk. And bread.');
    });

    it('wait for the next composer of their channel when this one goes', () => {
      const first = compose();
      first.fixture.componentRef.setInput('sender', () => undefined);
      first.fixture.componentRef.setInput('draftKey', 'channel-a');
      first.fixture.detectChanges();
      first.dictate();
      first.fixture.destroy();
      expect(voice.finish).toHaveBeenCalledTimes(1);
      voice.end('To channel A.');
      const next = compose();
      next.fixture.componentRef.setInput('sender', () => undefined);
      next.fixture.componentRef.setInput('draftKey', 'channel-b');
      next.fixture.detectChanges();
      expect(draftText(next.field)).toBe('');
      next.fixture.componentRef.setInput('draftKey', 'channel-a');
      next.fixture.detectChanges();
      expect(draftText(next.field)).toBe('To channel A.');
    });

    it('are dropped with a reply that is not kept', () => {
      const { fixture, dictate } = compose();
      fixture.componentRef.setInput('sender', () => undefined);
      fixture.detectChanges();
      dictate();
      fixture.componentRef.setInput('sender', null);
      fixture.detectChanges();
      expect(voice.cancel).toHaveBeenCalledTimes(1);
      expect(voice.finish).not.toHaveBeenCalled();
    });

    it('go with the message when the owner sends before the last ones came', async () => {
      const { fixture, field, dictate, speak } = compose();
      dictate();
      speak('Buy milk.');
      press(field, 'Enter');
      press(field, 'Enter');
      expect(facade.sent).toEqual([]);
      voice.end('And bread.');
      await fixture.whenStable();
      expect(facade.sent).toEqual(['Buy milk. And bread.']);
      expect(draftText(field)).toBe('');
    });

    it('hold the message back when the last ones could not be written', async () => {
      const { fixture, field, dictate, speak } = compose();
      dictate();
      speak('Buy milk.');
      press(field, 'Enter');
      voice.fail();
      await fixture.whenStable();
      expect(facade.sent).toEqual([]);
      expect(draftText(field)).toBe('Buy milk.');
      press(field, 'Enter');
      expect(facade.sent).toEqual(['Buy milk.']);
    });

    it('send nothing once their channel is gone, since the next one is open by then', async () => {
      const { fixture, field, dictate, speak } = compose();
      const sent = vi.fn();
      fixture.componentRef.setInput('sender', sent);
      fixture.componentRef.setInput('draftKey', 'channel-a');
      fixture.detectChanges();
      dictate();
      speak('For A only.');
      press(field, 'Enter');
      fixture.destroy();
      voice.end('Really.');
      await new Promise((resolve) => setTimeout(resolve));
      expect(sent).not.toHaveBeenCalled();
      expect(localStorage.getItem('channel-a')).toBe('For A only.');
    });

    it('keep the message a draft when the owner turned to a board meanwhile', async () => {
      const { fixture, field, dictate, speak } = compose();
      dictate();
      speak('Buy milk.');
      press(field, 'Enter');
      fixture.componentRef.setInput('scope', { kind: 'boards', id: 'b' });
      fixture.detectChanges();
      voice.end('And bread.');
      await fixture.whenStable();
      expect(facade.sent).toEqual([]);
      expect(draftText(field)).toBe('Buy milk. And bread.');
    });

    it('go out from the board when the owner sends again there', async () => {
      const { fixture, field, dictate, speak } = compose();
      dictate();
      speak('Buy milk.');
      press(field, 'Enter');
      fixture.componentRef.setInput('scope', { kind: 'boards', id: 'b' });
      fixture.detectChanges();
      press(field, 'Enter');
      voice.end('And bread.');
      await fixture.whenStable();
      expect(facade.sent).toEqual(['Buy milk. And bread.']);
    });

    it('stop with the place the owner leaves, whose composer may only be hidden', () => {
      const { fixture, dictate } = compose();
      dictate();
      expect(voice.finish).not.toHaveBeenCalled();
      fixture.componentRef.setInput('scope', { kind: 'channels', id: 'c' });
      fixture.detectChanges();
      expect(voice.finish).toHaveBeenCalledTimes(1);
    });

    it('are sent after a cancelled dictation whose own send still waits', async () => {
      const { fixture, field, dictate, speak } = compose();
      dictate();
      speak('Buy milk.');
      press(field, 'Enter');
      voice.cancel();
      fixture.detectChanges();
      dictate();
      press(field, 'Enter');
      voice.end('And bread.');
      await fixture.whenStable();
      expect(facade.sent).toEqual(['Buy milk. And bread.']);
    });

    it('do not reach the next reply when a composition held them back in a dropped one', () => {
      const { fixture, field, dictate, speak } = compose();
      fixture.componentRef.setInput('sender', () => undefined);
      fixture.detectChanges();
      dictate();
      field.dispatchEvent(new Event('compositionstart'));
      speak('To the first.');
      voice.end('');
      fixture.componentRef.setInput('sender', null);
      fixture.detectChanges();
      fixture.componentRef.setInput('sender', () => undefined);
      fixture.detectChanges();
      expect(draftText(field)).toBe('');
      expect(voice.takeWords('')).toBe('');
    });

    it('are not asked for again each time the owner leaves the draft they failed in', () => {
      const { fixture, dictate } = compose();
      dictate();
      void voice.finish();
      voice.fail();
      facade.selectedBotId.set('b2');
      fixture.detectChanges();
      expect(voice.finish).toHaveBeenCalledTimes(1);
      expect(voice.cancel).not.toHaveBeenCalled();
    });

    it('go with a message sent in the middle of a composition', async () => {
      const { fixture, field, dictate, speak } = compose();
      dictate();
      speak('Buy milk.');
      field.dispatchEvent(new Event('compositionstart'));
      fixture.componentInstance.send(new Event('submit'));
      voice.end('And bread.');
      await fixture.whenStable();
      expect(facade.sent).toEqual(['Buy milk. And bread.']);
      expect(draftText(field)).toBe('');
    });

    it('drop a caret left in the field while the owner works elsewhere', () => {
      const { field, dictate, speak } = compose('Buy');
      const search = document.createElement('input');
      search.className = 'elsewhere';
      document.body.append(search);
      dictate();
      search.focus();
      caretAtEnd(field);
      speak('milk.');
      expect(draftText(field)).toBe('Buy milk.');
      expect(field.contains(document.getSelection()!.anchorNode)).toBe(false);
    });

    it('do not bring the focus back when a waiting message leaves', async () => {
      const { fixture, field, dictate, speak } = compose();
      const search = document.createElement('input');
      search.className = 'elsewhere';
      document.body.append(search);
      dictate();
      speak('Buy milk.');
      press(field, 'Enter');
      search.focus();
      voice.end('');
      await fixture.whenStable();
      expect(facade.sent).toEqual(['Buy milk.']);
      expect(document.activeElement).toBe(search);
    });
  });

  describe('vim keys', () => {
    function vimComposer(): { fixture: ComponentFixture<ChatComposer>; field: HTMLElement } {
      TestBed.inject(Preferences).vimKeys.set(true);
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      TestBed.tick();
      fixture.detectChanges();
      return { fixture, field: editorOf(fixture.nativeElement) };
    }

    function press(field: HTMLElement, keys: string): void {
      for (const token of keys.match(/<[^>]+>|./gu) ?? []) {
        const key = token === '<Esc>' ? 'Escape' : token;
        field.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
      }
    }

    function badge(fixture: ComponentFixture<ChatComposer>): HTMLButtonElement | null {
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).querySelector('.vim-mode');
    }

    afterEach(() => TestBed.inject(Preferences).vimKeys.set(false));

    it('stay off by default: Escape and letters keep their usual work', () => {
      const fixture = TestBed.createComponent(ChatComposer);
      fixture.detectChanges();
      const field = editorOf(fixture.nativeElement);
      expect(badge(fixture)).toBeNull();
      type(field, 'hello');
      const letter = new KeyboardEvent('keydown', { key: 'x', cancelable: true });
      field.dispatchEvent(letter);
      expect(letter.defaultPrevented).toBe(false);
      expect(field.hasAttribute('data-vim')).toBe(false);
    });

    it('start in insert mode, and Escape enters normal mode, where letters are commands', () => {
      const { fixture, field } = vimComposer();
      expect(badge(fixture)?.textContent?.trim()).toBe('INSERT');
      type(field, 'hello world');
      press(field, '<Esc>');
      expect(badge(fixture)?.textContent?.trim()).toBe('NORMAL');
      expect(field.getAttribute('data-vim')).toBe('normal');
      press(field, '0x');
      expect(draftText(field)).toBe('ello world');
      press(field, 'dw');
      expect(draftText(field)).toBe('world');
      expect(beforeInput(field, 'insertText', 'q')).toBe(true);
      expect(beforeInput(field, 'deleteContentBackward')).toBe(true);
      press(field, 'u');
      expect(draftText(field)).toBe('ello world');
      press(field, 'u');
      expect(draftText(field)).toBe('hello world');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', ctrlKey: true }));
      expect(draftText(field)).toBe('ello world');
      press(field, 'A');
      expect(badge(fixture)?.textContent?.trim()).toBe('INSERT');
      expect(beforeInput(field, 'insertText', 'q')).toBe(false);
      (field.lastChild as Text).appendData('q');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      press(field, '<Esc>');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', ctrlKey: true }));
      expect(draftText(field)).toBe('ello worldq');
    });

    it('show the line o opens below the last one at once, and keep it on Escape', () => {
      const { fixture, field } = vimComposer();
      type(field, 'hello');
      press(field, '<Esc>o');
      expect(badge(fixture)?.textContent?.trim()).toBe('INSERT');
      expect(field.lastChild).toBe(field.querySelector('br[data-draft-end]'));
      expect(draftCaret(field)).toBe('hello\n'.length);
      expect(draftText(field)).toBe('hello');
      press(field, '<Esc>');
      expect(draftView(field)).toBe('hello\n');
      press(field, 'O');
      expect(draftView(field)).toBe('hello\n\n');
      expect(draftCaret(field)).toBe('hello\n'.length);
      expect(field.querySelectorAll('br[data-draft-end]').length).toBe(1);
      press(field, '<Esc>u');
      expect(draftView(field)).toBe('hello\n');
    });

    it('take back a whole stay in insert mode with one u', () => {
      const { field } = vimComposer();
      expect(beforeInput(field, 'insertText', 'h')).toBe(false);
      type(field, 'hello');
      press(field, '<Esc>u');
      expect(draftText(field)).toBe('');
    });

    it('delete a golem card whole, and paste it back as its tag', () => {
      const { fixture, field } = vimComposer();
      type(field, 'ask @Dora Deux');
      fixture.detectChanges();
      expect(tagNames(field)).toEqual(['Dora Deux']);
      press(field, '<Esc>0wx');
      expect(tagNames(field)).toEqual([]);
      expect(draftText(field).trim()).toBe('ask');
      press(field, 'P');
      expect(draftText(field)).toContain('@Dora Deux');
    });

    it('leave Enter to send, then start the next message in insert mode', () => {
      const { fixture, field } = vimComposer();
      type(field, 'hello');
      press(field, '<Esc>');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(facade.sent).toEqual(['hello']);
      expect(badge(fixture)?.textContent?.trim()).toBe('INSERT');
    });

    it('let Escape cancel a reply once in normal mode', () => {
      const { fixture, field } = vimComposer();
      facade.replyTo({ content: 'earlier' });
      fixture.detectChanges();
      press(field, '<Esc>');
      expect(facade.replyingTo()).not.toBeNull();
      press(field, '<Esc>');
      expect(facade.replyingTo()).toBeNull();
    });

    it('put the draft back after an input method composes in normal mode', () => {
      const { field } = vimComposer();
      type(field, 'hello');
      press(field, '<Esc>');
      field.dispatchEvent(new CompositionEvent('compositionstart'));
      (field.firstChild as Text).data = 'hel^lo';
      field.dispatchEvent(new CompositionEvent('compositionend'));
      expect(draftText(field)).toBe('hello');
    });

    it('edit lines of a multi-line draft, and keep a paste under the message cap', () => {
      const { field } = vimComposer();
      type(field, 'one\ntwo');
      press(field, '<Esc>ggo');
      paste(field, 'NEW');
      press(field, '<Esc>');
      expect(draftText(field)).toBe('one\nNEW\ntwo');
      press(field, 'jdd');
      expect(draftText(field)).toBe('one\nNEW');
      press(field, 'yy99p');
      expect(draftText(field).length).toBeLessThanOrEqual(messageMaxLength);
      type(field, 'a'.repeat(messageMaxLength - 2));
      press(field, '<Esc>0yl9p');
      expect(draftText(field).length).toBe(messageMaxLength);
    });

    it('select with v and V, act on the selection, and leave visual mode', () => {
      const { fixture, field } = vimComposer();
      type(field, 'hello world');
      press(field, '<Esc>0vl');
      expect(badge(fixture)?.textContent?.trim()).toBe('VISUAL');
      expect(field.getAttribute('data-vim')).toBe('visual');
      expect(document.getSelection()?.toString()).toBe('he');
      expect(beforeInput(field, 'insertText', 'q')).toBe(true);
      press(field, 'ed');
      expect(draftText(field)).toBe(' world');
      expect(badge(fixture)?.textContent?.trim()).toBe('NORMAL');
      type(field, 'one\ntwo');
      press(field, 'V');
      expect(badge(fixture)?.textContent?.trim()).toBe('V-LINE');
      expect(document.getSelection()?.toString()).toBe('two');
      press(field, 'd');
      expect(draftText(field)).toBe('one');
      press(field, 'v');
      badge(fixture)?.click();
      expect(badge(fixture)?.textContent?.trim()).toBe('NORMAL');
    });

    it('leave visual mode on a click or an edit the keys did not make', () => {
      const { fixture, field } = vimComposer();
      type(field, 'hello world');
      press(field, '<Esc>0v');
      field.dispatchEvent(new Event('pointerdown'));
      expect(badge(fixture)?.textContent?.trim()).toBe('NORMAL');
      press(field, 'v');
      expect(badge(fixture)?.textContent?.trim()).toBe('VISUAL');
      type(field, 'cut short');
      expect(badge(fixture)?.textContent?.trim()).toBe('NORMAL');
      press(field, '0x');
      expect(draftText(field)).toBe('ut short');
    });

    it('change a word, a quoted string, and back to a letter, with a card counted as one', () => {
      const { fixture, field } = vimComposer();
      type(field, 'ask @Dora Deux about "the plan" today');
      fixture.detectChanges();
      expect(tagNames(field)).toEqual(['Dora Deux']);
      press(field, '<Esc>0wwciw');
      paste(field, 'of');
      press(field, '<Esc>');
      expect(draftText(field)).toBe('ask @Dora Deux of "the plan" today');
      press(field, 'f"di"');
      expect(draftText(field)).toBe('ask @Dora Deux of "" today');
      press(field, '$cTo');
      paste(field, 'X');
      press(field, '<Esc>');
      expect(draftText(field)).toBe('ask @Dora Deux of "" toXy');
      press(field, '0wviwd');
      expect(tagNames(field)).toEqual([]);
      expect(draftText(field)).toBe('ask  of "" toXy');
    });

    it('change case and join lines without touching a golem card', () => {
      const { fixture, field } = vimComposer();
      type(field, 'ask @Dora Deux now');
      fixture.detectChanges();
      press(field, '<Esc>0gU$');
      expect(draftText(field)).toBe('ASK @Dora Deux NOW');
      expect(tagNames(field)).toEqual(['Dora Deux']);
      press(field, 'v$u');
      expect(draftText(field)).toBe('ask @Dora Deux now');
      press(field, '0~');
      expect(draftText(field)).toBe('Ask @Dora Deux now');
      press(field, 'A');
      paste(field, '\n   later');
      press(field, '<Esc>kJ');
      expect(draftText(field)).toBe('Ask @Dora Deux now later');
      expect(tagNames(field)).toEqual(['Dora Deux']);
    });

    it('repeat the last change with ., words typed after a change included', () => {
      const { field } = vimComposer();
      type(field, 'one two three four five');
      press(field, '<Esc>0dw.');
      expect(draftText(field)).toBe('three four five');
      press(field, 'x..');
      expect(draftText(field)).toBe('ee four five');
      press(field, 'wciw');
      paste(field, 'IV');
      press(field, '<Esc>w.');
      expect(draftText(field)).toBe('ee IV IV');
      press(field, 'u');
      expect(draftText(field)).toBe('ee IV five');
    });

    it('drop a count before ., or an operator the badge ends, from the next change', () => {
      const { fixture, field } = vimComposer();
      type(field, 'abcdefgh');
      press(field, '<Esc>03.x');
      expect(draftText(field)).toBe('bcdefgh');
      press(field, '.');
      expect(draftText(field)).toBe('cdefgh');
      press(field, 'd');
      badge(fixture)?.click();
      paste(field, 'Z');
      press(field, '<Esc>.');
      expect(draftText(field)).toBe('ZZcdefgh');
    });

    it('cancel a waiting f with Enter instead of sending', () => {
      const { field } = vimComposer();
      type(field, 'hello');
      press(field, '<Esc>f');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(facade.sent).toEqual([]);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(facade.sent).toEqual(['hello']);
    });

    it('say the mode a key switched to, for a screen reader', () => {
      const { fixture, field } = vimComposer();
      const status = () =>
        (fixture.nativeElement as HTMLElement).querySelector('.sr-only[role="status"]');
      expect(status()?.textContent?.trim()).toBe('Vim insert mode');
      type(field, 'hi');
      press(field, '<Esc>v');
      fixture.detectChanges();
      expect(status()?.textContent?.trim()).toBe('Vim visual mode');
    });

    it('draw the character under the caret as a block in normal mode only', () => {
      const highlights = new Map<string, { ranges: Range[] }>();
      vi.stubGlobal('CSS', { highlights });
      vi.stubGlobal(
        'Highlight',
        class {
          readonly ranges: Range[];
          constructor(...ranges: Range[]) {
            this.ranges = ranges;
          }
        },
      );
      try {
        const { field } = vimComposer();
        const block = () => highlights.get('vim-cursor')?.ranges[0]?.toString() ?? null;
        field.focus();
        type(field, 'hello');
        expect(block()).toBeNull();
        press(field, '<Esc>');
        expect(block()).toBe('o');
        expect(field.hasAttribute('data-vim-block')).toBe(true);
        press(field, '0');
        expect(block()).toBe('h');
        press(field, 'v');
        expect(block()).toBeNull();
        expect(field.hasAttribute('data-vim-block')).toBe(false);
        press(field, '<Esc>');
        expect(block()).toBe('h');
        field.blur();
        expect(block()).toBeNull();
        field.focus();
        press(field, 'i');
        expect(block()).toBeNull();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('switch the mode from the badge', () => {
      const { fixture, field } = vimComposer();
      type(field, 'hi');
      badge(fixture)?.click();
      expect(badge(fixture)?.textContent?.trim()).toBe('NORMAL');
      expect(badge(fixture)?.getAttribute('aria-label')).toBe('Vim normal mode, switch to insert');
      badge(fixture)?.click();
      expect(badge(fixture)?.textContent?.trim()).toBe('INSERT');
      expect(document.activeElement).toBe(field);
    });
  });
});
