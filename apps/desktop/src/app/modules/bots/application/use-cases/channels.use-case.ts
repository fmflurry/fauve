import type { TransferChannelRequest } from '@fauve/shared';
import { Injectable, inject } from '@angular/core';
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
import { ChannelsPort, type ChannelFilter } from '@/modules/bots/core/ports/channels.port';
import { toggledReactions } from '@/modules/bots/core/rules/reactions';

@Injectable()
export class ChannelsUseCase {
  private readonly port = inject(ChannelsPort);

  list(filter?: ChannelFilter): Observable<ChannelSummary[]> {
    return this.port.list(filter);
  }

  get(channelId: string): Observable<Channel> {
    return this.port.get(channelId);
  }

  transfer(request: TransferChannelRequest): Observable<Channel> {
    return this.port.transfer(request);
  }
  create(request: CreateChannelRequest): Observable<Channel> {
    return this.port.create(request);
  }

  startFromCard(request: StartCardChannelRequest): Observable<Channel> {
    return this.port.startFromCard(request);
  }

  update(channelId: string, patch: UpdateChannelRequest): Observable<Channel> {
    return this.port.update(channelId, patch);
  }

  post(
    channelId: string,
    text: string,
    attachments?: readonly OwnerFile[],
    replyToId?: string,
    id?: string,
    device?: DeviceDescriptor,
    spoken?: true,
  ): Observable<Channel> {
    return this.port.post(
      channelId,
      text,
      attachments,
      replyToId,
      id,
      device,
      ...(spoken ? [spoken] : []),
    );
  }

  react(message: ChannelMessage, reaction: MessageReaction): Observable<ChannelMessage> {
    return this.port.react(
      message.channelId,
      message.id,
      toggledReactions(message.reactions, reaction),
    );
  }

  stop(channelId: string, golemId?: string): Observable<Channel> {
    return this.port.stop(channelId, golemId);
  }

  resume(channelId: string): Observable<Channel> {
    return this.port.resume(channelId);
  }

  reassign(channelId: string, bearerId: string): Observable<Channel> {
    return this.port.reassign(channelId, bearerId);
  }

  remove(channelId: string): Observable<void> {
    return this.port.remove(channelId);
  }

  archive(channelId: string): Observable<Channel> {
    return this.port.archive(channelId);
  }
}
