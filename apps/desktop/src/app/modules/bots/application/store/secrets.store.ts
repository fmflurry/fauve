import type { SecretView } from '@fauve/shared';
import { Store } from 'flurryx';

interface SecretsStoreConfig {
  SECRETS: SecretView[];
}

export const SecretsStore = Store.for<SecretsStoreConfig>().build({ historyLimit: 0 });
