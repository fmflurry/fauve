import { translate } from '@/core/i18n';
import { Injectable, computed, inject } from '@angular/core';
import { Subject, type Observable } from 'rxjs';
import { ProviderSignInStore } from '@/modules/bots/application/store/provider-sign-in.store';
import { ProviderSignInUseCase } from '@/modules/bots/application/use-cases/provider-sign-in.use-case';
import { OAuthLoopback } from '@/modules/bots/infrastructure/adapters/oauth-loopback';

export type ProviderSignIn = {
  readonly agent: string;
  readonly phase: 'starting' | 'waiting' | 'finishing';
  readonly url: string | null;
  readonly needsCode: boolean;
  readonly userCode?: string;
  readonly error: string | null;
};

@Injectable()
export class ProviderSignInFacade {
  readonly store = inject(ProviderSignInStore);
  private readonly useCase = inject(ProviderSignInUseCase);
  private readonly loopback = inject(OAuthLoopback, { optional: true });
  private readonly signedInAgents = new Subject<string>();
  private attempt = 0;

  readonly signIn = computed<ProviderSignIn | null>(() => this.store.get('SIGN_IN')().data ?? null);
  readonly signedIn: Observable<string> = this.signedInAgents.asObservable();

  start(agent: string): void {
    if (this.signIn() !== null && this.signIn()?.agent !== agent) {
      this.cancel();
    }
    const current = this.step({
      agent,
      phase: 'starting',
      url: null,
      needsCode: true,
      error: null,
    });
    this.useCase.start(agent).subscribe({
      next: ({ url, needsCode, userCode }) => {
        if (current()) {
          const waiting: ProviderSignIn = {
            agent,
            phase: 'waiting',
            url,
            needsCode,
            ...(userCode ? { userCode } : {}),
            error: null,
          };
          const stillWaiting = this.step(waiting);
          if (!needsCode && !userCode) {
            this.captureRemoteCallback(waiting, stillWaiting);
          }
        }
      },
      error: (error: unknown) => {
        if (current()) {
          this.step({
            agent,
            phase: 'waiting',
            url: null,
            needsCode: true,
            error: message(error),
          });
        }
      },
    });
  }

  submitCode(code: string): void {
    const waiting = this.signIn();
    const trimmed = code.trim();
    if (waiting === null || waiting.phase !== 'waiting' || !waiting.needsCode || trimmed === '') {
      return;
    }
    this.finish(waiting, this.useCase.finish(waiting.agent, trimmed));
  }

  confirm(): void {
    const waiting = this.signIn();
    if (waiting === null || waiting.phase !== 'waiting' || waiting.needsCode) {
      return;
    }
    this.loopback?.cancelCapture();
    this.finish(waiting, this.useCase.wait(waiting.agent));
  }

  cancel(): void {
    const current = this.signIn();
    if (current === null) {
      return;
    }
    this.reset();
    this.useCase.cancel(current.agent).subscribe({ error: () => undefined });
  }

  reset(): void {
    this.attempt += 1;
    this.loopback?.cancelCapture();
    this.store.clear('SIGN_IN');
  }

  private captureRemoteCallback(waiting: ProviderSignIn, stillWaiting: () => boolean): void {
    if (waiting.url === null || this.loopback?.available() !== true) {
      return;
    }
    const target = loopbackCallbackTarget(waiting.agent, waiting.url);
    if (target === null) {
      return;
    }
    void this.loopback
      .capture(target.port, target.path)
      .then((callbackUrl) => {
        if (stillWaiting()) {
          this.finish(waiting, this.useCase.finish(waiting.agent, callbackUrl));
        }
      })
      .catch(() => undefined);
  }

  private finish(waiting: ProviderSignIn, done: Observable<void>): void {
    const current = this.step({ ...waiting, phase: 'finishing', error: null });
    done.subscribe({
      complete: () => {
        if (current()) {
          this.reset();
          this.signedInAgents.next(waiting.agent);
        }
      },
      error: (error: unknown) => {
        if (current()) {
          this.step({ ...waiting, phase: 'waiting', error: message(error) });
        }
      },
    });
  }

  private step(signIn: ProviderSignIn): () => boolean {
    const attempt = ++this.attempt;
    this.store.update('SIGN_IN', { data: signIn });
    return () => attempt === this.attempt;
  }
}

export function loopbackCallbackTarget(
  agent: string,
  signInUrl: string,
): { readonly port: number; readonly path: string } | null {
  try {
    const parsed = new URL(signInUrl);
    const redirect = parsed.searchParams.get('redirect_uri');
    if (redirect !== null) {
      const target = new URL(redirect);
      const port = Number(target.port);
      if (
        target.protocol === 'http:' &&
        (target.hostname === '127.0.0.1' || target.hostname === 'localhost') &&
        Number.isInteger(port) &&
        port >= 1024 &&
        port <= 65535
      ) {
        return { port, path: target.pathname || '/callback' };
      }
    }
  } catch {
    // Fall through to agent default below.
  }
  return agent === 'vibe' ? { port: 8766, path: '/callback' } : null;
}

function message(error: unknown): string {
  return error instanceof Error && error.message !== ''
    ? error.message
    : translate('The sign-in failed');
}
