import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import type { McpServerView, McpSignInStart } from '@fauve/shared';
import { openExternal } from '@/context-menu/clipboard';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';

const notice = /MCP server "fauve-([^"]+)" needs authentication/g;

export function mcpSignInNames(replies: readonly string[]): readonly string[] {
  return [
    ...new Set(
      replies.flatMap((text) => [...text.matchAll(notice)].map((match) => match[1] ?? '')),
    ),
  ].filter((name) => name !== '');
}

@Component({
  selector: 'li[fauveMcpSignInCard]',
  templateUrl: './mcp-sign-in-card.component.html',
  styleUrl: './mcp-sign-in-card.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[hidden]': '!needed()' },
})
export class McpSignInCard {
  protected readonly tr = translate;

  private readonly edits = inject(ContextEditFacade);

  readonly botId = input.required<string>();
  readonly name = input.required<string>();

  private readonly found = signal<{
    readonly scope: string;
    readonly server: McpServerView;
  } | null>(null);
  private readonly reload = signal(0);
  readonly starting = signal(false);
  readonly error = this.edits.error;

  readonly needed = computed(() => {
    const server = this.found()?.server;
    return server !== undefined && 'signedIn' in server && !server.signedIn;
  });
  readonly signInError = computed(() => {
    const server = this.found()?.server;
    return server !== undefined && 'signInError' in server ? server.signInError : null;
  });
  readonly signingIn = computed(() => {
    const signIn = this.edits.signIn();
    const found = this.found();
    return signIn !== null &&
      found !== null &&
      signIn.botId === found.scope &&
      signIn.name === this.name()
      ? signIn.start
      : null;
  });

  constructor() {
    effect((onCleanup) => {
      this.reload();
      const subscription = this.edits.findMcpServer(this.botId(), this.name()).subscribe({
        next: (found) => this.found.set(found),
        error: () => this.found.set(null),
      });
      onCleanup(() => subscription.unsubscribe());
    });
    let wasSigningIn = false;
    effect(() => {
      const signingIn = this.signingIn() !== null;
      if (signingIn || this.error() !== null) {
        this.starting.set(false);
      }
      if (wasSigningIn && !signingIn) {
        this.reload.update((count) => count + 1);
      }
      wasSigningIn = signingIn;
    });
  }

  signIn(): void {
    const found = this.found();
    if (found === null) {
      return;
    }
    this.starting.set(true);
    this.edits.signInMcpServer(found.scope, this.name(), (start) => this.open(start));
  }

  open(start: McpSignInStart): void {
    const url =
      start.mode === 'device'
        ? (start.verificationUriComplete ?? start.verificationUri)
        : start.authorizationUrl;
    openExternal(url).catch(() => undefined);
  }
}
