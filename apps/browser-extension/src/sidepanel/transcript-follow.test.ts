import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Transcript } from '../core/chat-turn';
import { TranscriptView } from './Transcript';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = { clientHeight: 600, scrollHeight: 2000, scrollTop: 0 };

const state = (draft: string, pending: Transcript['pending'] = null): Transcript => ({
  messages: [
    {
      id: 'a1',
      botId: '00000000-0000-4000-8000-000000000001',
      role: 'assistant',
      content: 'An earlier reply',
      createdAt: '2026-12-01T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
    },
  ],
  pending,
  draft,
  status: null,
  approval: null,
  streaming: draft.length > 0,
  error: null,
  acknowledged: true,
});

describe('the side panel transcript while a reply streams', () => {
  let container: HTMLElement;
  let root: Root;

  const render = (transcript: Transcript): void => {
    act(() => {
      root.render(createElement(TranscriptView, { transcript, onDecide: () => undefined }));
    });
  };
  const panel = (): HTMLElement => container.querySelector('.transcript')!;
  const token = (draft: string): void => {
    box.scrollHeight += 100;
    render(state(draft));
  };
  const scrollTo = (top: number): void => {
    box.scrollTop = top;
    act(() => {
      panel().dispatchEvent(new Event('scroll'));
    });
  };

  beforeEach(() => {
    box.scrollHeight = 2000;
    box.scrollTop = 0;
    for (const key of ['clientHeight', 'scrollHeight'] as const) {
      Object.defineProperty(HTMLDivElement.prototype, key, {
        configurable: true,
        get: () => box[key],
      });
    }
    Object.defineProperty(HTMLDivElement.prototype, 'scrollTop', {
      configurable: true,
      get: () => box.scrollTop,
      set: (top: number) => {
        box.scrollTop = Math.max(0, Math.min(top, box.scrollHeight - box.clientHeight));
      },
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    for (const key of ['clientHeight', 'scrollHeight', 'scrollTop']) {
      delete (HTMLDivElement.prototype as unknown as Record<string, unknown>)[key];
    }
  });

  it('opens on the newest message and follows each token while the owner reads the end', () => {
    render(state(''));
    expect(box.scrollTop).toBe(1400);
    token('Hello');
    token('Hello there');
    expect(box.scrollTop).toBe(1600);
    expect(container.querySelector('.jump-latest')).toBeNull();
  });

  it('leaves an owner who scrolled up where they read, and offers the way down', () => {
    render(state(''));
    scrollTo(900);
    token('Hello');
    token('Hello there');
    expect(box.scrollTop).toBe(900);
    expect(container.querySelector('.jump-latest')?.textContent).toBe('New reply ↓');
  });

  it('stops on a wheel up before any scroll event', () => {
    render(state(''));
    act(() => {
      panel().dispatchEvent(new WheelEvent('wheel', { deltaY: -30 }));
    });
    token('Hello');
    expect(box.scrollTop).toBe(1400);
  });

  it('follows again once the owner scrolls back down to the end', () => {
    render(state(''));
    scrollTo(900);
    token('Hello');
    scrollTo(1480);
    token('Hello there');
    expect(box.scrollTop).toBe(1600);
  });

  it('brings the owner back on a send and on the way-down button', () => {
    render(state(''));
    scrollTo(300);
    token('Hello');
    act(() => {
      container.querySelector<HTMLButtonElement>('.jump-latest')!.click();
    });
    expect(box.scrollTop).toBe(1500);
    expect(container.querySelector('.jump-latest')).toBeNull();

    scrollTo(300);
    box.scrollHeight += 100;
    render(state('', { requestId: 'p1', content: 'And now?' }));
    expect(box.scrollTop).toBe(1600);
  });
});
