import { LastingProviderError } from './provider-retry.js';

const refusal =
  /(?:\b401\b|\b403\b|unauthori[sz]ed|unauthenticated|not authenticated|authentication (?:is )?required|needs authentication|invalid_token|invalid_grant|token (?:has )?expired|expired (?:access )?token|www-authenticate|sign[- ]?in (?:is )?required|requires (?:a |an )?(?:sign[- ]?in|authentication)|oauth[^.]{0,40}(?:expired|refused|revoked))/i;

export function mcpAuthRefusal(text: string): boolean {
  return refusal.test(text);
}

export const maxMcpAuthRefusals = 2;

export function mcpSignInNotice(names: readonly string[]): string {
  return names
    .filter((name) => name.length > 0)
    .map(
      (name) =>
        `MCP server "fauve-${name}" needs authentication: its tools stay unavailable until you sign in.`,
    )
    .join('\n');
}

export function saysNeedsSignIn(text: string, name: string): boolean {
  return text.includes(`MCP server "fauve-${name}" needs authentication`);
}

export class McpSignInNeededError extends LastingProviderError {
  constructor(readonly server: string) {
    super(
      `Stopped: MCP server ${server} needs the owner's sign-in; sign in from Agent settings so its tools run again.`,
    );
    this.name = 'McpSignInNeededError';
  }
}
