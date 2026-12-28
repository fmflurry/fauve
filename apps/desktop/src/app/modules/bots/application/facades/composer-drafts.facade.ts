import { Injectable, computed, inject } from '@angular/core';
import { immutable } from 'flurryx';
import { GatewayConnection } from '@/connection/gateway-connection';
import type { ComposerDraft } from '@/modules/bots/core/models/composer-draft.model';
import { ComposerDraftsStore } from '../store/composer-drafts.store';
import { Untracked } from '../store/untracked';

@Injectable({ providedIn: 'root' })
export class ComposerDraftsFacade {
  private readonly connection = inject(GatewayConnection);
  private readonly store = inject(ComposerDraftsStore);
  key(botId: string): string {
    return JSON.stringify([this.connection.activeId(), this.connection.current(), botId]);
  }

  readonly pending = computed(() =>
    Object.values(this.store.get('DRAFTS')().data ?? {}).some(
      (entry) =>
        entry?.data &&
        (entry.data.attachments.length > 0 ||
          entry.data.pieces.some((piece) => typeof piece !== 'string' || !!piece.trim())),
    ),
  );

  read(key: string): ComposerDraft | undefined {
    return this.store.get('DRAFTS')().data?.[key]?.data;
  }

  @Untracked()
  save(key: string, draft: ComposerDraft): void {
    if (!draft.pieces.length && !draft.attachments.length) {
      this.clear(key);
      return;
    }
    this.store.updateKeyedOne('DRAFTS', key, immutable(draft));
  }

  @Untracked()
  clear(key: string): void {
    this.store.clearKeyedOne('DRAFTS', key);
  }
}
