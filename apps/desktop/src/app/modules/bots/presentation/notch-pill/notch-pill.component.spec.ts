import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Subject, of, type Observable } from 'rxjs';
import { NotchWindowFacade } from '@/modules/bots/application/facades/notch-window.facade';
import { NotchWindowPort } from '@/modules/bots/core/ports/notch.port';
import type { NotchNotice } from '@/modules/bots/core/rules/notch-notice';
import { NotchPill } from '@/modules/bots/presentation/notch-pill/notch-pill.component';

const notice: NotchNotice = {
  botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Bug Fixer',
  appearance: null,
  kind: 'reply',
  text: 'Fixed the flaky test.',
};

class FakeWindow extends NotchWindowPort {
  first: unknown = notice;
  readonly incoming = new Subject<unknown>();
  readonly calls: string[] = [];

  current(): Observable<{ notice: unknown; topInset: number }> {
    return of({ notice: this.first, topInset: 32 });
  }

  notices(): Observable<unknown> {
    return this.incoming.asObservable();
  }

  reply(botId: string, text: string): Observable<void> {
    this.calls.push(`reply ${botId} ${text}`);
    return of(undefined);
  }

  open(botId: string): Observable<void> {
    this.calls.push(`open ${botId}`);
    return of(undefined);
  }

  dismiss(): Observable<void> {
    this.calls.push('dismiss');
    return of(undefined);
  }

  layout(body: number): Observable<void> {
    this.calls.push(`layout ${body}`);
    return of(undefined);
  }
}

describe('NotchPill', () => {
  let port: FakeWindow;
  let fixture: ComponentFixture<NotchPill>;

  const render = (): HTMLElement => {
    fixture = TestBed.createComponent(NotchPill);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };
  const button = (host: HTMLElement, name: string): HTMLButtonElement => {
    const found = Array.from(host.querySelectorAll('button')).find(
      (item) => (item.getAttribute('aria-label') ?? item.textContent ?? '').trim() === name,
    );
    if (found === undefined) {
      throw new Error(`no button ${name}`);
    }
    return found;
  };

  beforeEach(() => {
    localStorage.clear();
    port = new FakeWindow();
    TestBed.configureTestingModule({
      imports: [NotchPill],
      providers: [NotchWindowFacade, { provide: NotchWindowPort, useValue: port }],
    });
  });

  it('shows the golem, its reply, and a Message button under the notch', () => {
    const host = render();
    expect(host.querySelector('.name')?.textContent).toBe('Bug Fixer');
    expect(host.querySelector('.text')?.textContent?.trim()).toBe('Fixed the flaky test.');
    expect(host.querySelector('fauve-bot-avatar')?.getAttribute('data-bot-id')).toBe(notice.botId);
    expect(host.querySelector<HTMLElement>('.pill')?.style.paddingTop).toBe('38px');
    expect(button(host, 'Message')).toBeTruthy();
    expect(document.documentElement.classList.contains('notch-window')).toBe(true);
  });

  it('types a reply in place and sends it with Enter', () => {
    const host = render();
    button(host, 'Message').click();
    fixture.detectChanges();
    const field = host.querySelector('textarea');
    if (field === null) {
      throw new Error('no reply field');
    }
    expect(field.getAttribute('aria-label')).toBe('Reply to Bug Fixer');
    expect(document.activeElement).toBe(field);
    field.value = 'thanks, ship it';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    fixture.detectChanges();
    expect(port.calls).toEqual([`reply ${notice.botId} thanks, ship it`]);
    expect(host.querySelector('.pill')).toBeNull();
  });

  it('Escape folds the reply first, then dismisses the pill', () => {
    const host = render();
    button(host, 'Message').click();
    fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(host.querySelector('textarea')).toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(port.calls).toEqual(['dismiss']);
  });

  it('offers Review for an approval, which opens the golem in the app', () => {
    port.first = { ...notice, kind: 'approval', text: 'write_file notes/a.txt' };
    const host = render();
    expect(host.querySelector('.text')?.textContent?.trim()).toBe('Needs your approval');
    expect(host.querySelector('.text')?.getAttribute('title')).toBe('write_file notes/a.txt');
    button(host, 'Review').click();
    expect(port.calls).toEqual([`open ${notice.botId}`]);
  });

  it('expands from the name, and Open still opens the golem', () => {
    const host = render();
    button(host, 'Expand Bug Fixer notification').click();
    fixture.detectChanges();
    expect(host.querySelector('textarea')).not.toBeNull();
    button(host, 'Open Bug Fixer').click();
    expect(port.calls).toEqual([`open ${notice.botId}`]);
    port.incoming.next(notice);
    fixture.detectChanges();
    button(host, 'Dismiss').click();
    expect(port.calls).toEqual([`open ${notice.botId}`, 'dismiss']);
  });

  it('shows the whole message with the reply field, Open, and Send when expanded', () => {
    const long = 'Je confie le changement à Fauve Dev, puisque la suite demande du code.';
    port.first = { ...notice, text: long };
    const host = render();
    button(host, 'Message').click();
    fixture.detectChanges();
    expect(host.querySelector('.message')?.textContent).toBe(long);
    expect(host.querySelector('.text')).toBeNull();
    expect(button(host, 'Open Bug Fixer')).toBeTruthy();
    expect(button(host, 'Send').type).toBe('submit');
  });

  it('asks the shell to fit the window to the pill below the notch', () => {
    let resized: (() => void) | null = null;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    try {
      const host = render();
      const pill = host.querySelector<HTMLElement>('.pill');
      if (pill === null || resized === null) {
        throw new Error('no observed pill');
      }
      Object.defineProperty(pill, 'offsetHeight', { configurable: true, value: 242 });
      (resized as () => void)();
      expect(port.calls).toEqual(['layout 210']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
