import { Injectable, inject } from '@angular/core';
import {
  parseChannel,
  parseChannelList,
  parseChannelMessage,
  type Channel,
  type ChannelMessage,
  type ChannelSummary,
  type CreateChannelRequest,
  type MessageReaction,
  type OwnerFile,
  type StartCardChannelRequest,
  type UpdateChannelRequest,
  stripHiddenText,
  type DeviceDescriptor,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { ChannelsPort, type ChannelFilter } from '@/modules/bots/core/ports/channels.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class ChannelsGatewayAdapter extends ChannelsPort {
  private readonly endpoint = inject(GatewayEndpoint);

  list(filter?: ChannelFilter): Observable<ChannelSummary[]> {
    const query = new URLSearchParams();
    if (filter !== undefined) {
      query.set('boardId', filter.boardId);
      if (filter.cardId !== undefined) {
        query.set('cardId', filter.cardId);
      }
    }
    const search = query.size > 0 ? `?${query.toString()}` : '';
    return request(() => this.endpoint.get(`/v1/channels${search}`)).pipe(
      map((payload) => {
        const parsed = parseChannelList(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The channel list is invalid');
        }
        return parsed.data.channels;
      }),
    );
  }

  get(channelId: string): Observable<Channel> {
    return request(() => this.endpoint.get(channelPath(channelId))).pipe(map(channel));
  }

  transfer(body: import('@fauve/shared').TransferChannelRequest): Observable<Channel> {
    return request(() => this.endpoint.post('/v1/channels/transfer', body)).pipe(map(channel));
  }

  create(body: CreateChannelRequest): Observable<Channel> {
    const cleaned: CreateChannelRequest = {
      ...body,
      title: stripHiddenText(body.title),
      ...(body.message === undefined ? {} : { message: stripHiddenText(body.message) }),
    };
    return request(() => this.endpoint.post('/v1/channels', cleaned)).pipe(map(channel));
  }

  startFromCard(body: StartCardChannelRequest): Observable<Channel> {
    return request(() => this.endpoint.post('/v1/channels/from-card', body)).pipe(map(channel));
  }

  update(channelId: string, patch: UpdateChannelRequest): Observable<Channel> {
    return request(() => this.endpoint.patch(channelPath(channelId), patch)).pipe(map(channel));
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
    return this.act(channelId, 'messages', {
      ...(id === undefined ? {} : { id }),
      text: stripHiddenText(text),
      ...(attachments?.length === 1 ? { attachment: attachments[0] } : {}),
      ...(attachments !== undefined && attachments.length > 1
        ? { attachments: [...attachments] }
        : {}),
      ...(replyToId === undefined ? {} : { replyToId }),
      ...(device === undefined ? {} : { device }),
      ...(spoken ? { spoken } : {}),
    });
  }

  react(
    channelId: string,
    messageId: string,
    reactions: readonly MessageReaction[],
  ): Observable<ChannelMessage> {
    return request(() =>
      this.endpoint.patch(`${channelPath(channelId)}/messages/${encodeURIComponent(messageId)}`, {
        reactions,
      }),
    ).pipe(
      map((payload) => {
        const parsed = parseChannelMessage(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The channel message is invalid');
        }
        return parsed.data;
      }),
    );
  }

  stop(channelId: string, golemId?: string): Observable<Channel> {
    return this.act(channelId, 'stop', golemId === undefined ? {} : { golemId });
  }

  resume(channelId: string): Observable<Channel> {
    return this.act(channelId, 'resume', {});
  }

  reassign(channelId: string, bearerId: string): Observable<Channel> {
    return this.act(channelId, 'reassign', { bearerId });
  }

  remove(channelId: string): Observable<void> {
    return request(() => this.endpoint.delete(channelPath(channelId))).pipe(map(() => undefined));
  }

  archive(channelId: string): Observable<Channel> {
    return this.act(channelId, 'archive', {});
  }

  private act(channelId: string, action: string, body: unknown): Observable<Channel> {
    return request(() => this.endpoint.post(`${channelPath(channelId)}/${action}`, body)).pipe(
      map(channel),
    );
  }
}

function request(send: () => Promise<unknown>): Observable<unknown> {
  return defer(() => from(send()));
}

function channelPath(channelId: string): string {
  return `/v1/channels/${encodeURIComponent(channelId)}`;
}

function channel(payload: unknown): Channel {
  const parsed = parseChannel(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid', 'The channel is invalid');
  }
  return parsed.data;
}
