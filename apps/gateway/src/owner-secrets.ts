import { redactSecretValues } from '@fauve/shared';
import type { BotStore } from './store.js';

export function redactOwnerMessage(
  store: Pick<BotStore, 'redactableSecretsFor'>,
  botId: string,
  content: string,
  log?: (line: string) => void,
): string {
  const values = store.redactableSecretsFor(botId);
  if (values.size === 0) {
    return content;
  }
  const redacted = redactSecretValues(content, values);
  if (redacted.names.length > 0) {
    log?.(
      `owner message: secret value replaced by its reference: bot=${botId} names=${redacted.names.join(',')}`,
    );
  }
  return redacted.text;
}
