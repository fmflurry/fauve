import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { KeyboardViewport, keyboardSettleMs } from '@/core/keyboard-viewport';

describe('KeyboardViewport', () => {
  const visualViewport = Object.assign(new EventTarget(), { offsetTop: 0 });
  let innerHeight = 844;
  let innerWidth = 390;

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
    delete (document.body as { offsetHeight?: number }).offsetHeight;
    delete (document.documentElement as { scrollHeight?: number }).scrollHeight;
    delete (navigator as { standalone?: boolean }).standalone;
    visualViewport.offsetTop = 0;
    innerHeight = 844;
    innerWidth = 390;
  });

  interface Device {
    readonly coarse: boolean;
    readonly displayStandalone: boolean;
    readonly navigatorStandalone?: boolean;
  }
  const homeScreenPhone: Device = { coarse: true, displayStandalone: true };

  const start = (device: Device = homeScreenPhone): { scrollTo: ReturnType<typeof vi.fn> } => {
    vi.useFakeTimers();
    const answers: Record<string, boolean> = {
      '(pointer: coarse)': device.coarse,
      '(display-mode: standalone)': device.displayStandalone,
    };
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: answers[query] ?? false,
      media: query,
    }));
    if (device.navigatorStandalone !== undefined) {
      Object.defineProperty(navigator, 'standalone', {
        configurable: true,
        value: device.navigatorStandalone,
      });
    }
    vi.stubGlobal('visualViewport', visualViewport);
    vi.spyOn(window, 'innerHeight', 'get').mockImplementation(() => innerHeight);
    vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => innerWidth);
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    TestBed.inject(KeyboardViewport);
    return { scrollTo };
  };

  const scroller = (top: number): { top: () => number; lose: () => void } => {
    const element = document.createElement('ol');
    let value = top;
    Object.defineProperty(element, 'scrollTop', {
      get: () => value,
      set: (next: number) => {
        value = next;
      },
    });
    document.body.append(element);
    return {
      top: () => value,
      lose: () => {
        value = 0;
      },
    };
  };

  const watchLayout = (...scrollers: { lose: () => void }[]): string[] => {
    const seen: string[] = [];
    Object.defineProperty(document.body, 'offsetHeight', {
      configurable: true,
      get: () => {
        seen.push(document.body.style.display);
        if (document.body.style.display === 'none') {
          scrollers.forEach((kept) => kept.lose());
        }
        return 0;
      },
    });
    return seen;
  };

  const field = (): HTMLElement => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    document.body.append(editor);
    return editor;
  };

  const dismissKeyboard = (editor: HTMLElement): void => {
    editor.focus();
    editor.blur();
    vi.advanceTimersByTime(keyboardSettleMs);
  };

  it('scrolls back and re-measures a viewport the keyboard left panned and short', () => {
    const { scrollTo } = start();
    const transcript = scroller(1200);
    const layout = watchLayout(transcript);
    const editor = field();
    innerHeight = 553;
    visualViewport.offsetTop = 291;

    dismissKeyboard(editor);

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    expect(layout).toEqual(['none']);
    expect(document.body.style.display).toBe('');
    expect(transcript.top()).toBe(1200);
  });

  it('only scrolls back a viewport the keyboard left panned at its full height', () => {
    const { scrollTo } = start();
    const layout = watchLayout();
    const editor = field();
    visualViewport.offsetTop = 291;

    dismissKeyboard(editor);

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    expect(layout).toEqual([]);
  });

  it('keeps where the owner scrolled a page longer than the screen', () => {
    const { scrollTo } = start();
    const layout = watchLayout();
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => 2400,
    });
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(900);
    const editor = field();
    innerHeight = 553;
    visualViewport.offsetTop = 291;

    dismissKeyboard(editor);

    expect(layout).toEqual(['none']);
    expect(scrollTo.mock.calls).toEqual([[0, 900]]);
  });

  it('repairs when the visual viewport grows back with no field focused', () => {
    const { scrollTo } = start();
    visualViewport.offsetTop = 291;

    visualViewport.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(keyboardSettleMs);

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('reads a turn the viewport reports before the window does', () => {
    start();
    const layout = watchLayout();
    innerWidth = 844;
    innerHeight = 390;

    visualViewport.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(keyboardSettleMs);

    expect(layout).toEqual([]);
  });

  it('keeps CSS animations where the re-measure found them', () => {
    start();
    class FakeCSSAnimation {
      currentTime: number | null;
      readonly finish = vi.fn();
      readonly effect: {
        target: Element;
        pseudoElement: null;
        getComputedTiming: () => { endTime: number };
      };
      constructor(
        readonly animationName: string,
        target: Element,
        currentTime: number,
        endTime: number,
      ) {
        this.currentTime = currentTime;
        this.effect = { target, pseudoElement: null, getComputedTiming: () => ({ endTime }) };
      }
    }
    vi.stubGlobal('CSSAnimation', FakeCSSAnimation);
    const spinner = document.createElement('span');
    const letter = document.createElement('li');
    document.body.append(spinner, letter);
    const spinning = new FakeCSSAnimation('spin', spinner, 700, Infinity);
    const spunAgain = new FakeCSSAnimation('spin', spinner, 0, Infinity);
    const unfoldedAgain = new FakeCSSAnimation('letter-unfold', letter, 0, 400);
    const pulsing = new FakeCSSAnimation('pulse', letter, 0, Infinity);
    let hidden = false;
    Object.defineProperty(document.body, 'offsetHeight', {
      configurable: true,
      get: () => {
        hidden = true;
        return 0;
      },
    });
    document.getAnimations = (() =>
      hidden
        ? [spunAgain, unfoldedAgain, pulsing]
        : [spinning]) as unknown as typeof document.getAnimations;
    onTestFinished(() => {
      delete (document as { getAnimations?: unknown }).getAnimations;
    });
    const editor = field();
    innerHeight = 553;

    dismissKeyboard(editor);

    expect(hidden).toBe(true);
    expect(spunAgain.currentTime).toBe(700);
    expect(spunAgain.finish).not.toHaveBeenCalled();
    expect(unfoldedAgain.finish).toHaveBeenCalled();
    expect(pulsing.finish).not.toHaveBeenCalled();
  });

  it('tries a stuck height once until a field raises the keyboard again', () => {
    start();
    const layout = watchLayout();
    const editor = field();
    const button = document.createElement('button');
    document.body.append(button);
    innerHeight = 553;

    dismissKeyboard(editor);
    button.focus();
    button.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    vi.advanceTimersByTime(keyboardSettleMs);
    expect(layout).toEqual(['none']);

    dismissKeyboard(editor);
    expect(layout).toEqual(['none', 'none']);
  });

  it('gives the focus back to a button the re-measure took it from', () => {
    start();
    const button = document.createElement('button');
    document.body.append(button);
    const editor = field();
    editor.focus();
    button.focus();
    const refocus = vi.spyOn(button, 'focus');
    Object.defineProperty(document.body, 'offsetHeight', {
      configurable: true,
      get: () => {
        Object.defineProperty(document, 'activeElement', {
          configurable: true,
          get: () => document.body,
        });
        return 0;
      },
    });
    onTestFinished(() => {
      delete (document as { activeElement?: Element }).activeElement;
    });
    innerHeight = 553;

    vi.advanceTimersByTime(keyboardSettleMs);

    expect(refocus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('leaves the viewport alone while a field still holds the keyboard', () => {
    const { scrollTo } = start();
    const layout = watchLayout();
    const first = field();
    const second = field();
    innerHeight = 553;
    visualViewport.offsetTop = 291;

    first.focus();
    second.focus();
    vi.advanceTimersByTime(keyboardSettleMs);
    visualViewport.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(keyboardSettleMs);

    expect(scrollTo).not.toHaveBeenCalled();
    expect(layout).toEqual([]);
  });

  it('takes a turned phone’s new height as its full height', () => {
    start();
    const layout = watchLayout();
    const editor = field();
    innerWidth = 844;
    innerHeight = 390;
    window.dispatchEvent(new Event('resize'));

    dismissKeyboard(editor);

    expect(layout).toEqual([]);
  });

  it('repairs an app Safari reports as on the home screen', () => {
    const { scrollTo } = start({
      coarse: true,
      displayStandalone: false,
      navigatorStandalone: true,
    });
    visualViewport.offsetTop = 291;

    visualViewport.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(keyboardSettleMs);

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('does nothing in a Safari tab on a phone', () => {
    const { scrollTo } = start({ coarse: true, displayStandalone: false });
    const layout = watchLayout();
    const editor = field();
    innerHeight = 553;
    visualViewport.offsetTop = 291;

    dismissKeyboard(editor);

    expect(scrollTo).not.toHaveBeenCalled();
    expect(layout).toEqual([]);
  });

  it('does nothing in an app installed on a computer', () => {
    const { scrollTo } = start({ coarse: false, displayStandalone: true });
    const layout = watchLayout();
    const editor = field();
    innerHeight = 553;
    visualViewport.offsetTop = 291;

    dismissKeyboard(editor);
    visualViewport.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(keyboardSettleMs);

    expect(scrollTo).not.toHaveBeenCalled();
    expect(layout).toEqual([]);
  });
});
