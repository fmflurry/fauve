import type { TransferChannelRequest } from '@fauve/shared';
import type {
  Channel,
  ChannelMessage,
  ChannelSummary,
  CreateChannelRequest,
  MessageReaction,
  OwnerFile,
  StartCardChannelRequest,
  UpdateChannelRequest,
  DeviceDescriptor,
} from '@fauve/shared';
import type { Observable } from 'rxjs';

export type ChannelFilter = { readonly boardId: string; readonly cardId?: string };

export abstract class ChannelsPort {
  abstract list(filter?: ChannelFilter): Observable<ChannelSummary[]>;
  abstract get(channelId: string): Observable<Channel>;
  abstract transfer(request: TransferChannelRequest): Observable<Channel>;
  abstract create(request: CreateChannelRequest): Observable<Channel>;
  abstract startFromCard(request: StartCardChannelRequest): Observable<Channel>;
  abstract update(channelId: string, patch: UpdateChannelRequest): Observable<Channel>;
  abstract post(
    channelId: string,
    text: string,
    attachments?: readonly OwnerFile[],
    replyToId?: string,
    id?: string,
    device?: DeviceDescriptor,
    spoken?: true,
  ): Observable<Channel>;
  abstract react(
    channelId: string,
    messageId: string,
    reactions: readonly MessageReaction[],
  ): Observable<ChannelMessage>;
  abstract stop(channelId: string, golemId?: string): Observable<Channel>;
  abstract resume(channelId: string): Observable<Channel>;
  abstract reassign(channelId: string, bearerId: string): Observable<Channel>;
  abstract remove(channelId: string): Observable<void>;
  abstract archive(channelId: string): Observable<Channel>;
}
