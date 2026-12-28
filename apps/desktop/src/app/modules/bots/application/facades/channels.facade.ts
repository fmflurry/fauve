import { translate } from '@/core/i18n';
import { chatHistory } from '../../core/rules/chat-history';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import type { TransferChannelRequest } from '@fauve/shared';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  channelActions,
  type Channel,
  type ChannelMessage,
  type ChannelSummary,
  type ChannelSteering,
  type CreateChannelRequest,
  type MessageReaction,
  type OwnerFile,
} from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, map, type Observable } from 'rxjs';
import { ChannelCall } from '../services/channel-call';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { DeviceOriginStore } from '@/modules/bots/application/store/device-origin.store';
import { ChannelsStore } from '@/modules/bots/application/store/channels.store';
import { ChannelsUseCase } from '@/modules/bots/application/use-cases/channels.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';
import { newDeviceId } from '@/connection/device-identity';
import {
  postFailure,
  settleOutbox,
  threadWithOutbox,
  type ChannelOutboxEntry,
  type ChannelThreadEntry,
} from '@/modules/bots/core/rules/channel-outbox';
import {
  channelEditDraft,
  channelEditPatch,
  draftCount,
  draftTitleError,
  leavingWhileAnswering,
  toggleDraftGolem,
} from '@/modules/bots/core/rules/channel-edit';

type Failed = (message: string) => void;

type WatchedCard = { readonly boardId: string; readonly cardId: string };

const noChannels: readonly ChannelSummary[] = [];
const noOutbox: readonly ChannelOutboxEntry[] = [];
const noThread: readonly ChannelThreadEntry[] = [];

@Injectable()
export class ChannelsFacade {
  private readonly changes = inject(ChannelChanges);
  readonly store = inject(ChannelsStore);
  private readonly deviceOrigin = inject(DeviceOriginStore);
  private readonly useCase = inject(ChannelsUseCase);
  private readonly destroyRef = inject(DestroyRef);
  private readonly errorState = signal<string | null>(null);
  private readonly busyState = signal(false);
  private readonly removedState = signal<string | null>(null);
  readonly removed = this.removedState.asReadonly();
  private wanted = false;
  private openId: string | null = null;
  private card: WatchedCard | null = null;
  private listReads = 0;
  private openReads = 0;
  private cardReads = 0;

  readonly channels = computed(() => this.store.get('CHANNELS')().data ?? noChannels);
  readonly listed = computed(() => this.store.get('CHANNELS')().data !== undefined);
  readonly channel = computed(() => this.store.get('OPEN_CHANNEL')().data ?? null);
  readonly voiceCall = computed(() => {
    const channel = this.channel();
    if (!channel?.bearerId || !channelActions(channel).post) return null;
    return new ChannelCall(
      channel.id,
      channel.bearerId,
      channel.title,
      this.useCase,
      this.changes,
      this.deviceOrigin.get('DEVICE')().data ?? undefined,
    );
  });
  private readonly outbox = computed(() => this.store.get('CHANNEL_OUTBOX')().data ?? noOutbox);
  readonly thread = computed(() => {
    const channel = this.channel();
    return channel === null ? noThread : chatHistory(threadWithOutbox(channel, this.outbox()));
  });
  readonly cardChannel = computed(() => this.store.get('CARD_CHANNEL')().data ?? null);
  readonly error = this.errorState.asReadonly();
  readonly busy = this.busyState.asReadonly();
  readonly replyingTo = computed(() => {
    const target = this.store.get('CHANNEL_REPLY')().data ?? null;
    const channel = this.channel();
    if (target === null || channel === null || target.channelId !== channel.id) {
      return null;
    }
    return channel.messages.find((message) => message.id === target.id) ?? null;
  });

  private readonly editErrorState = signal<string | null>(null);
  readonly editDraft = computed(() => this.store.get('CHANNEL_EDIT')().data ?? null);
  readonly editError = this.editErrorState.asReadonly();
  readonly editCount = computed(() => {
    const draft = this.editDraft();
    return draft === null ? 0 : draftCount(draft);
  });
  readonly editTitleError = computed(() => {
    const draft = this.editDraft();
    return draft === null ? null : draftTitleError(draft);
  });
  readonly editPatch = computed(() => {
    const channel = this.channel();
    const draft = this.editDraft();
    return channel === null || draft === null ? null : channelEditPatch(channel, draft);
  });
  readonly editLeaving = computed(() => {
    const channel = this.channel();
    const draft = this.editDraft();
    return channel === null || draft === null ? [] : leavingWhileAnswering(channel, draft);
  });

  constructor() {
    this.store.clearAll();
    this.changes.changes.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((channelId) => {
      if (this.wanted) {
        this.load();
      }
      if (this.openId !== null && (channelId === null || channelId === this.openId)) {
        this.readOpen(this.openId);
      }
      if (this.card !== null) {
        this.readCard(this.card);
      }
    });
  }

  @Untracked()
  load(): void {
    this.wanted = true;
    const read = ++this.listReads;
    this.useCase
      .list()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError((error: unknown) => {
          if (read === this.listReads) {
            this.errorState.set(reason(error, translate('Could not read the channels')));
          }
          return EMPTY;
        }),
        filter(() => read === this.listReads),
        syncToStore(this.store, 'CHANNELS'),
      )
      .subscribe();
  }

  @Untracked()
  open(channelId: string | null): void {
    if (channelId === this.openId) {
      return;
    }
    this.removedState.set(null);
    this.openId = channelId;
    this.store.clear('OPEN_CHANNEL');
    this.store.clear('CHANNEL_REPLY');
    this.cancelEdit();
    if (channelId !== null) {
      this.readOpen(channelId);
    } else {
      this.openReads += 1;
    }
  }

  @Untracked()
  transfer(
    request: TransferChannelRequest,
    created: (channel: Channel) => void,
    failed: Failed,
  ): void {
    this.useCase
      .transfer(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (channel) => {
          this.load();
          created(channel);
        },
        error: (error: unknown) =>
          failed(reason(error, translate('Could not transfer these messages.'))),
      });
  }

  @Untracked()
  create(request: CreateChannelRequest, created: (channel: Channel) => void, failed: Failed): void {
    this.useCase
      .create(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (channel) => {
          this.load();
          created(channel);
        },
        error: (error: unknown) => failed(reason(error, translate('The channel was not created'))),
      });
  }

  @Untracked()
  post(text: string, sent: () => void, attachments?: readonly OwnerFile[]): void {
    const channel = this.channel();
    if (channel === null || channel.id !== this.openId || !channelActions(channel).post) {
      return;
    }
    const replyToId = this.replyingTo()?.id;
    const entry: ChannelOutboxEntry = {
      id: newDeviceId(),
      channelId: channel.id,
      text,
      ...(replyToId === undefined ? {} : { replyToId }),
      ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
      createdAt: new Date().toISOString(),
      state: 'sending',
    };
    this.writeOutbox([...this.outbox(), entry]);
    this.store.clear('CHANNEL_REPLY');
    sent();
    this.send(entry);
  }

  @Untracked()
  retry(messageId: string): void {
    const entry = this.outbox().find((item) => item.id === messageId);
    if (entry === undefined || entry.state !== 'failed') {
      return;
    }
    this.send(this.markOutbox(entry.id, 'sending') ?? entry);
  }

  @Untracked()
  discard(messageId: string): void {
    const outbox = this.outbox();
    if (outbox.some((item) => item.id === messageId && item.state === 'failed')) {
      this.writeOutbox(outbox.filter((item) => item.id !== messageId));
    }
  }

  @Untracked()
  replyTo(message: ChannelMessage | null): void {
    if (message === null || message.channelId !== this.openId) {
      this.store.clear('CHANNEL_REPLY');
      return;
    }
    this.store.update('CHANNEL_REPLY', { data: message });
  }

  @Untracked()
  react(message: ChannelMessage, reaction: MessageReaction): void {
    const channel = this.channel();
    if (channel === null || channel.id !== message.channelId || channel.state === 'archived') {
      return;
    }
    const current = channel.messages.find((entry) => entry.id === message.id) ?? message;
    this.useCase
      .react(current, reaction)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => this.patchMessage(updated),
        error: (error: unknown) => this.errorState.set(reason(error, translate('Could not react'))),
      });
  }

  @Untracked()
  stop(golemId?: string): void {
    this.act(
      (id) => this.useCase.stop(id, golemId),
      golemId === undefined
        ? translate('The channel did not stop')
        : translate('The agent did not stop'),
    );
  }

  @Untracked()
  resume(): void {
    this.act((id) => this.useCase.resume(id), translate('The channel did not resume'));
  }

  @Untracked()
  reassign(bearerId: string): void {
    this.act(
      (id) => this.useCase.reassign(id, bearerId),
      translate('The channel was not reassigned'),
    );
  }

  @Untracked()
  startEdit(): void {
    const channel = this.channel();
    if (channel === null || !channelActions(channel).edit) {
      return;
    }
    this.editErrorState.set(null);
    this.store.update('CHANNEL_EDIT', { data: channelEditDraft(channel) });
  }

  @Untracked()
  editTitle(title: string): void {
    const draft = this.editDraft();
    if (draft !== null) {
      this.store.update('CHANNEL_EDIT', { data: { ...draft, title } });
    }
  }

  @Untracked()
  editSteering(steering: ChannelSteering): void {
    const draft = this.editDraft();
    if (draft) this.store.update('CHANNEL_EDIT', { data: { ...draft, steering } });
  }

  @Untracked()
  toggleEditGolem(golemId: string): void {
    const draft = this.editDraft();
    const channel = this.channel();
    if (draft !== null && channel !== null) {
      this.store.update('CHANNEL_EDIT', {
        data: toggleDraftGolem(draft, channel.bearerId, golemId),
      });
    }
  }

  @Untracked()
  cancelEdit(): void {
    this.editErrorState.set(null);
    this.store.clear('CHANNEL_EDIT');
  }

  @Untracked()
  saveEdit(): void {
    const draft = this.editDraft();
    if (draft === null || this.busyState()) {
      return;
    }
    const invalid = draftTitleError(draft);
    if (invalid !== null) {
      this.editErrorState.set(invalid);
      return;
    }
    const patch = this.editPatch();
    if (patch === null) {
      this.cancelEdit();
      return;
    }
    this.editErrorState.set(null);
    this.act(
      (id) => this.useCase.update(id, patch),
      translate('The channel was not saved'),
      () => this.cancelEdit(),
      (message) => this.editErrorState.set(message),
    );
  }

  @Untracked()
  remove(id: string): void {
    if (this.busyState()) return;
    this.busyState.set(true);
    this.errorState.set(null);
    this.useCase
      .remove(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busyState.set(false);
          this.forget(id);
        },
        error: (error: unknown) => {
          this.busyState.set(false);
          if (error instanceof GatewayRequestError && error.code === 'channel_not_found')
            this.forget(id);
          else this.errorState.set(reason(error, translate('The channel was not deleted')));
        },
      });
  }

  private forget(id: string): void {
    this.writeOutbox(this.outbox().filter((entry) => entry.channelId !== id));
    if (this.openId === id) {
      this.open(null);
    }
    this.removedState.set(id);
    if (this.wanted) this.load();
  }

  @Untracked()
  archive(): void {
    this.act((id) => this.useCase.archive(id), translate('The channel was not archived'));
  }

  @Untracked()
  watchCard(boardId: string | null, cardId: string | null): void {
    const card = boardId === null || cardId === null ? null : { boardId, cardId };
    if (card?.boardId === this.card?.boardId && card?.cardId === this.card?.cardId) {
      return;
    }
    this.card = card;
    this.store.clear('CARD_CHANNEL');
    if (card === null) {
      this.cardReads += 1;
    } else {
      this.readCard(card);
    }
  }

  @Untracked()
  startFromCard(
    boardId: string,
    cardId: string,
    started: (channel: Channel) => void,
    failed: Failed,
  ): void {
    this.useCase
      .startFromCard({ boardId, cardId })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (channel) => {
          if (this.card?.boardId === boardId && this.card.cardId === cardId) {
            this.store.update('CARD_CHANNEL', {
              data: channel.state === 'archived' ? null : channel,
            });
          }
          started(channel);
        },
        error: (error: unknown) => failed(reason(error, translate('The channel did not start'))),
      });
  }

  dismissError(): void {
    this.errorState.set(null);
  }

  private send(entry: ChannelOutboxEntry): void {
    const beforePost = this.openReads;
    this.errorState.set(null);
    this.useCase
      .post(
        entry.channelId,
        entry.text,
        entry.attachments,
        entry.replyToId,
        entry.id,
        this.deviceOrigin.get('DEVICE')().data ?? undefined,
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (channel) => {
          if (
            this.openId === channel.id &&
            !this.channel()?.messages.some((row) => row.id === entry.id)
          ) {
            // A live read can already contain the finished reply when the POST returns.
            const refresh =
              this.openReads !== beforePost &&
              channel.messages.some((row) => row.status === 'running');
            this.openReads += 1;
            this.store.update('OPEN_CHANNEL', { data: channel });
            if (refresh) this.readOpen(channel.id);
          }
          this.writeOutbox(settleOutbox(this.outbox(), channel));
          if (this.wanted) {
            this.load();
          }
        },
        error: (error: unknown) => {
          this.markOutbox(entry.id, 'failed');
          this.errorState.set(postFailure(error));
        },
      });
  }

  private writeOutbox(outbox: readonly ChannelOutboxEntry[]): void {
    this.store.update('CHANNEL_OUTBOX', { data: outbox });
  }

  private markOutbox(
    messageId: string,
    state: ChannelOutboxEntry['state'],
  ): ChannelOutboxEntry | null {
    let marked: ChannelOutboxEntry | null = null;
    this.writeOutbox(
      this.outbox().map((item) => {
        if (item.id !== messageId) {
          return item;
        }
        marked = { ...item, state };
        return marked;
      }),
    );
    return marked;
  }

  private patchMessage(updated: ChannelMessage): void {
    const channel = this.channel();
    if (channel === null || channel.id !== updated.channelId) {
      return;
    }
    this.store.update('OPEN_CHANNEL', {
      data: {
        ...channel,
        messages: channel.messages.map((entry) => (entry.id === updated.id ? updated : entry)),
      },
    });
  }

  private readOpen(channelId: string): void {
    const read = ++this.openReads;
    this.useCase
      .get(channelId)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError((error: unknown) => {
          if (read === this.openReads) {
            if (error instanceof GatewayRequestError && error.code === 'channel_not_found')
              this.forget(channelId);
            else this.errorState.set(reason(error, translate('Could not open the channel')));
          }
          return EMPTY;
        }),
        filter(() => read === this.openReads),
        syncToStore(this.store, 'OPEN_CHANNEL'),
      )
      .subscribe();
  }

  private readCard(card: WatchedCard): void {
    const read = ++this.cardReads;
    this.useCase
      .list(card)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => EMPTY),
        filter(() => read === this.cardReads),
        map((channels) => channels.find((entry) => entry.state !== 'archived') ?? null),
        syncToStore(this.store, 'CARD_CHANNEL'),
      )
      .subscribe();
  }

  private act(
    task: (channelId: string) => Observable<Channel>,
    fallback: string,
    done: () => void = () => undefined,
    failed: Failed = (message) => this.errorState.set(message),
  ): void {
    const channelId = this.openId;
    if (channelId === null || this.busyState()) {
      return;
    }
    this.busyState.set(true);
    this.errorState.set(null);
    task(channelId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (channel) => {
          this.busyState.set(false);
          if (this.openId === channel.id) {
            this.openReads += 1;
            this.store.update('OPEN_CHANNEL', { data: channel });
          }
          if (this.wanted) {
            this.load();
          }
          done();
        },
        error: (error: unknown) => {
          this.busyState.set(false);
          failed(reason(error, fallback));
        },
      });
  }
}

function reason(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
}
