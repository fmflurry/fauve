import { TestBed } from '@angular/core/testing';
import { EMPTY, Subject, type Observable } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { BrowserControlFacade } from '@/modules/bots/application/facades/browser-control.facade';
import { BrowserControlStore } from '@/modules/bots/application/store/browser-control.store';
import { LoadBotContextUseCase } from '@/modules/bots/application/use-cases/load-bot-context.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';

class FakeBrowserRoutes {
  calls: string[] = [];
  replies: Subject<string>[] = [];
  private reply(call: string): Observable<string> {
    this.calls.push(call);
    const reply = new Subject<string>();
    this.replies.push(reply);
    return reply;
  }
  takeover(botId: string): Observable<string> {
    return this.reply(`takeover ${botId}`);
  }
  open(botId: string): Observable<string> {
    return this.reply(`open ${botId}`);
  }
  release(botId: string): Observable<string> {
    return this.reply(`release ${botId}`);
  }
  answer(phase: string): void {
    const reply = this.replies.shift();
    reply?.next(phase);
    reply?.complete();
  }
  fail(error: Error): void {
    this.replies.shift()?.error(error);
  }
}

class FakeScreen extends FullscreenPort {
  calls: string[] = [];
  enter(): void {
    this.calls.push('enter');
  }
  exit(): void {
    this.calls.push('exit');
  }
  changes(): Observable<boolean> {
    return EMPTY;
  }
}

class FakeBots {
  selected: string | null = null;
  panelPhase = 'open';
  noted: string[] = [];
  browserPhaseFor(botId: string): string | null {
    return this.selected === botId ? this.panelPhase : null;
  }
  noteBrowserPhase(botId: string, phase: string): void {
    this.noted.push(`${botId} ${phase}`);
    if (this.selected === botId) {
      this.panelPhase = phase;
    }
  }
}

function setup() {
  const routes = new FakeBrowserRoutes();
  const screen = new FakeScreen();
  const bots = new FakeBots();
  TestBed.configureTestingModule({
    providers: [
      BrowserControlFacade,
      { provide: LoadBotContextUseCase, useValue: routes },
      { provide: FullscreenPort, useValue: screen },
      { provide: BotsFacade, useValue: bots },
    ],
  });
  return { facade: TestBed.inject(BrowserControlFacade), routes, screen, bots };
}

afterEach(() => TestBed.inject(BrowserControlStore).clearAll?.());

describe('BrowserControlFacade (ADR 0257)', () => {
  it('asks for full screen in the click, shows the golem, and takes the browser over', () => {
    const { facade, routes, screen, bots } = setup();
    facade.takeControl('a');
    expect(screen.calls).toEqual(['enter']);
    expect(facade.shown()).toBe('a');
    expect(facade.changing('a')).toBe(true);
    expect(routes.calls).toEqual(['takeover a']);
    routes.answer('taken_over');
    expect(facade.changing('a')).toBe(false);
    expect(facade.phase('a')).toBe('taken_over');
    expect(bots.noted).toEqual(['a taken_over']);
    expect(facade.error('a')).toBeNull();
  });

  it('opens a closed browser, taken over, instead', () => {
    const { facade, routes } = setup();
    facade.takeControl('a');
    routes.fail(new GatewayRequestError('browser_closed', 'The browser is closed'));
    expect(routes.calls).toEqual(['takeover a', 'open a']);
    routes.answer('taken_over');
    expect(facade.phase('a')).toBe('taken_over');
    expect(facade.shown()).toBe('a');
  });

  it('comes back to the chat and says why when the browser cannot be taken over', () => {
    const { facade, routes, screen } = setup();
    facade.takeControl('a');
    routes.fail(new GatewayRequestError('forbidden', 'Forbidden'));
    expect(routes.calls).toEqual(['takeover a']);
    expect(facade.shown()).toBeNull();
    expect(screen.calls).toEqual(['enter', 'exit']);
    expect(facade.error('a')).toBe('Forbidden');
    expect(facade.changing('a')).toBe(false);
  });

  it('leaves full screen keeping the takeover, and Release gives the browser back', () => {
    const { facade, routes } = setup();
    facade.takeControl('a');
    routes.answer('taken_over');
    facade.leave();
    expect(facade.shown()).toBeNull();
    expect(facade.phase('a')).toBe('taken_over');
    facade.show('a');
    expect(facade.shown()).toBe('a');
    facade.release('a');
    expect(facade.shown()).toBeNull();
    expect(routes.calls).toEqual(['takeover a', 'release a']);
    routes.answer('open');
    expect(facade.phase('a')).toBe('open');
  });

  it("reads the open golem's phase from the panel, so a takeover there shows on the card", () => {
    const { facade, bots } = setup();
    bots.selected = 'a';
    bots.panelPhase = 'taken_over';
    expect(facade.phase('a')).toBe('taken_over');
    expect(facade.phase('b')).toBeNull();
  });
});
