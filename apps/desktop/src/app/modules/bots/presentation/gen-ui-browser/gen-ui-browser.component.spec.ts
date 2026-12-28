import { TestBed } from '@angular/core/testing';
import type { BrowserCard, BrowserCardSecret } from '@fauve/shared/browser-card';
import { signal } from '@angular/core';
import { Subject, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserCardFacade } from '@/modules/bots/application/facades/browser-card.facade';
import { BrowserControlFacade } from '@/modules/bots/application/facades/browser-control.facade';
import { BrowserCardStore } from '@/modules/bots/application/store/browser-card.store';
import { BrowserCardUseCase } from '@/modules/bots/application/use-cases/browser-card.use-case';
import type { KeepSecret } from '@/modules/bots/presentation/gen-ui/gen-ui.component';
import { GenUiBrowser, browserCardRefreshMs } from './gen-ui-browser.component';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const password = 'Hunter2-taskboard!';

const page: BrowserCard = {
  open: true,
  url: 'https://app.taskboard.example/login',
  title: 'TaskBoard',
  thumbnail: 'data:image/jpeg;base64,AAAA',
  noThumbnail: null,
};

class FakeCards {
  reads: string[] = [];
  replies: Subject<BrowserCard>[] = [];
  read(id: string): Observable<BrowserCard> {
    this.reads.push(id);
    const reply = new Subject<BrowserCard>();
    this.replies.push(reply);
    return reply;
  }
}

class FakeControl {
  readonly shown = signal<string | null>(null);
  readonly phases = signal<Readonly<Record<string, string>>>({});
  readonly busy = signal(false);
  readonly problem = signal<string | null>(null);
  calls: string[] = [];
  phase(id: string): string | null {
    return this.phases()[id] ?? null;
  }
  changing(): boolean {
    return this.busy();
  }
  error(): string | null {
    return this.problem();
  }
  takeControl(id: string): void {
    this.calls.push(`takeControl ${id}`);
    this.shown.set(id);
  }
  show(id: string): void {
    this.calls.push(`show ${id}`);
    this.shown.set(id);
  }
  release(id: string): void {
    this.calls.push(`release ${id}`);
  }
}

afterEach(() => {
  vi.useRealTimers();
  TestBed.inject(BrowserCardStore).clearAll?.();
});

function render(
  options: {
    secrets?: BrowserCardSecret[];
    hosts?: string[] | null;
    keepSecret?: KeepSecret | null;
    url?: string;
    draft?: boolean;
  } = {},
) {
  const cards = new FakeCards();
  const control = new FakeControl();
  TestBed.configureTestingModule({ imports: [GenUiBrowser] });
  TestBed.overrideComponent(GenUiBrowser, {
    set: {
      providers: [
        BrowserCardFacade,
        { provide: BrowserCardUseCase, useValue: cards },
        { provide: BrowserControlFacade, useValue: control },
      ],
    },
  });
  const fixture = TestBed.createComponent(GenUiBrowser);
  fixture.componentRef.setInput('botId', botId);
  fixture.componentRef.setInput('secrets', options.secrets ?? []);
  fixture.componentRef.setInput('hosts', options.hosts ?? null);
  fixture.componentRef.setInput('keepSecret', options.keepSecret ?? null);
  fixture.componentRef.setInput('url', options.url ?? '');
  fixture.componentRef.setInput('draft', options.draft ?? false);
  const sent: string[] = [];
  fixture.componentInstance.send.subscribe((text) => sent.push(text));
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const field = (label: string) =>
    host.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | HTMLSelectElement;
  const set = (label: string, value: string, type = 'input') => {
    const input = field(label);
    input.value = value;
    input.dispatchEvent(new Event(type));
    fixture.detectChanges();
  };
  const press = (text: string) => {
    const button = [...host.querySelectorAll('button')].find(
      (each) => each.textContent?.trim() === text,
    );
    if (button === undefined) {
      throw new Error(`no ${text} button`);
    }
    button.click();
    fixture.detectChanges();
  };
  const answer = (card: BrowserCard) => {
    cards.replies.at(-1)?.next(card);
    cards.replies.at(-1)?.complete();
    fixture.detectChanges();
  };
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((each) => each.textContent?.includes(text)) ?? null;
  return { fixture, host, sent, cards, control, field, set, press, answer, button };
}

const secrets: BrowserCardSecret[] = [
  { name: 'TASKBOARD_EMAIL', kind: 'email', label: 'Email' },
  { name: 'TASKBOARD_PASSWORD', kind: 'password', label: 'Password' },
];

describe('GenUiBrowser (ADR 0256)', () => {
  it("reads the golem's browser and shows its page, title, and thumbnail", () => {
    const { host, cards, answer } = render();
    expect(cards.reads).toEqual([botId]);
    expect(host.textContent).toContain('Reading the browser…');
    answer(page);
    expect(host.querySelector('.title')?.textContent).toContain('TaskBoard');
    expect(host.querySelector('.url')?.textContent).toBe('https://app.taskboard.example/login');
    expect(host.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
  });

  it('says why no thumbnail shows', () => {
    const { host, answer } = render();
    answer({ ...page, thumbnail: null, noThumbnail: 'secret_site' });
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('.none')?.textContent).toContain(
      'No preview on a site with a vault secret',
    );
    answer({ open: false, url: null, title: null, thumbnail: null, noThumbnail: 'no_page' });
  });

  it('shows why the browser could not be read', () => {
    const { host, cards, fixture } = render();
    cards.replies[0]?.error(new Error('Forbidden'));
    fixture.detectChanges();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Forbidden');
  });

  it('sends one owner message per button, each naming its tool, and reads the page again', () => {
    vi.useFakeTimers();
    const { sent, set, press, cards, host } = render({ url: 'https://example.com/' });
    press('Open');
    set('Field to type in', '#q');
    set('Text to type', 'golem');
    press('Type');
    set('Element to click', 'Search');
    press('Click');
    press('Read the page');
    expect(sent).toEqual([
      'Open "https://example.com/" in your browser with browser_open, then tell me in a line or two what the page shows.',
      'In your browser, type "golem" in the field "#q" with browser_type.',
      'In your browser, click "Search" with browser_click.',
      'Read the page open in your browser with browser_read, then tell me in a line or two what it shows.',
    ]);
    expect((host.querySelector('[aria-label="Text to type"]') as HTMLInputElement).value).toBe('');
    expect(cards.reads).toHaveLength(1);
    vi.advanceTimersByTime(browserCardRefreshMs[0]);
    expect(cards.reads).toHaveLength(2);
    vi.advanceTimersByTime(browserCardRefreshMs[1]);
    expect(cards.reads).toHaveLength(3);
  });

  it('stores a new secret first, then sends only its reference', async () => {
    const kept: [string, string, unknown][] = [];
    const keepSecret: KeepSecret = async (name, value, target) => {
      kept.push([name, value, target]);
    };
    const { sent, set, press, field, host, fixture } = render({
      secrets,
      hosts: ['app.taskboard.example'],
      keepSecret,
    });
    set('Secret', 'TASKBOARD_PASSWORD', 'change');
    set('Field to fill', '#password');
    const value = field('New value for Password (optional)') as HTMLInputElement;
    expect(value.type).toBe('password');
    set('New value for Password (optional)', password);
    press('Fill');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(kept).toEqual([['TASKBOARD_PASSWORD', password, { hosts: ['app.taskboard.example'] }]]);
    expect(sent).toEqual([
      'In your browser, fill the field "#password" with {{secrets.TASKBOARD_PASSWORD}}: run browser_type with the text {{secrets.TASKBOARD_PASSWORD}} as is.',
    ]);
    expect(sent.join('\n')).not.toContain(password);
    expect(value.value).toBe('');
    expect(host.textContent).toContain("Stored in this golem's vault as TASKBOARD_PASSWORD");
    expect(host.textContent).not.toContain(password);
  });

  it('types the stored value with no new one, binding nothing', () => {
    const keepSecret = vi.fn<KeepSecret>();
    const { sent, press, host } = render({ secrets: [secrets[1]!], keepSecret });
    expect(host.querySelector('.only')?.textContent).toBe('Password');
    expect(host.textContent).toContain("For the page this golem's browser has open");
    press('Fill');
    expect(keepSecret).not.toHaveBeenCalled();
    expect(sent[0]).toContain('{{secrets.TASKBOARD_PASSWORD}}');
    expect(sent[0]).toContain('the field that fits on the page');
  });

  it('sends nothing when the secret is not stored, and says why', async () => {
    const keepSecret: KeepSecret = () => Promise.reject(new Error('secret_shared'));
    const { sent, set, press, fixture, host } = render({ secrets, keepSecret });
    set('Secret', 'TASKBOARD_PASSWORD', 'change');
    set('New value for Password (optional)', password);
    press('Fill');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(sent).toEqual([]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'The secret was not stored, so nothing was sent. secret_shared',
    );
  });

  it('refuses a value it cannot keep, and an email that is not one', () => {
    const { sent, set, press, host } = render({ secrets, keepSecret: null });
    set('New value for Email (optional)', 'not-an-email');
    press('Fill');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'This does not look like an email',
    );
    set('New value for Email (optional)', 'owner@example.com');
    press('Fill');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'This chat cannot store a secret, so nothing was sent.',
    );
    expect(sent).toEqual([]);
  });

  it('never sends in clear text the value waiting in the vault field', () => {
    const { sent, set, press, host } = render({ secrets, keepSecret: async () => undefined });
    set('Secret', 'TASKBOARD_PASSWORD', 'change');
    set('New value for Password (optional)', password);
    set('Text to type', `my password is ${password}`);
    press('Type');
    expect(sent).toEqual([]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Use Fill instead');
  });

  it('shows a password in clear only on the eye, and an email in clear', () => {
    const { set, press, field } = render({ secrets });
    expect((field('New value for Email (optional)') as HTMLInputElement).type).toBe('email');
    set('Secret', 'TASKBOARD_PASSWORD', 'change');
    expect((field('New value for Password (optional)') as HTMLInputElement).type).toBe('password');
    press('👁');
    expect((field('New value for Password (optional)') as HTMLInputElement).type).toBe('text');
  });

  it('sends nothing while the reply is still a draft', () => {
    const { sent, press, host } = render({ draft: true, url: 'https://example.com/' });
    press('Open');
    press('Read the page');
    expect(sent).toEqual([]);
    expect(
      [...host.querySelectorAll('button')].filter((button) => button.disabled).length,
    ).toBeGreaterThan(2);
  });
});

describe('GenUiBrowser take control (ADR 0257)', () => {
  it('takes the browser over and shows it full screen in one click, sending no message', () => {
    const { button, control, sent, fixture } = render();
    button('Take control')?.click();
    fixture.detectChanges();
    expect(control.calls).toEqual([`takeControl ${botId}`]);
    expect(sent).toEqual([]);
  });

  it('once taken over, offers Full screen and Release, and reads the page on the way back', () => {
    const { button, control, cards, host, fixture } = render();
    control.phases.set({ [botId]: 'taken_over' });
    fixture.detectChanges();
    expect(button('Take control')).toBeNull();
    expect(host.textContent).toContain('the golem cannot drive it until you release it');
    button('Full screen')?.click();
    fixture.detectChanges();
    expect(control.calls).toEqual([`show ${botId}`]);
    const reads = cards.reads.length;
    control.shown.set(null);
    fixture.detectChanges();
    expect(cards.reads.length).toBe(reads + 1);
    button('Release')?.click();
    expect(control.calls).toEqual([`show ${botId}`, `release ${botId}`]);
  });

  it('says why the browser could not be taken over', () => {
    const { control, host, fixture } = render();
    control.problem.set('The browser is signing in on the host');
    fixture.detectChanges();
    expect(host.textContent).toContain('The browser is signing in on the host');
  });

  it('does nothing from a draft', () => {
    const { button, control, fixture } = render({ draft: true });
    const take = button('Take control');
    expect(take?.disabled).toBe(true);
    fixture.componentInstance.takeControl();
    expect(control.calls).toEqual([]);
  });
});
