import { Store, type KeyedResourceData } from 'flurryx';
import type { ComposerDraft } from '@/modules/bots/core/models/composer-draft.model';

interface ComposerDraftsStoreConfig {
  DRAFTS: KeyedResourceData<string, ComposerDraft>;
}

export const ComposerDraftsStore = Store.for<ComposerDraftsStoreConfig>().build({
  historyLimit: 0,
});
