import { Injectable, inject } from '@angular/core';
import type { ChatMessage, DeviceDescriptor, OwnerFile, Place } from '@fauve/shared';
import type { Observable } from 'rxjs';
import {
  SendMessagePort,
  type ChatTurnSnapshot,
  type VoiceDelivery,
} from '@/modules/bots/core/ports/send-message.port';

/** The arguments that end a call, without the ones that say nothing. */
export function rest<T>(call: T | undefined, viewing: Place | undefined): [T?, Place?] {
  return viewing !== undefined ? [call, viewing] : call !== undefined ? [call] : [];
}

@Injectable()
export class SendMessageUseCase {
  private readonly port = inject(SendMessagePort);

  execute(
    botId: string,
    content: string,
    replyToId?: string,
    requestId?: string,
    screenshotPng?: string,
    sessionId?: string,
    attachments?: readonly OwnerFile[],
    device?: DeviceDescriptor,
    speech?: VoiceDelivery,
    viewing?: Place,
  ): Observable<ChatTurnSnapshot> {
    return this.port.send(
      botId,
      content,
      replyToId,
      requestId,
      screenshotPng,
      sessionId,
      attachments,
      device,
      ...rest(speech, viewing),
    );
  }

  steer(
    botId: string,
    content: string,
    replyToId: string | undefined,
    requestId: string,
    device?: DeviceDescriptor,
    voiceCallId?: string,
    viewing?: Place,
  ): Observable<ChatMessage | null> {
    return this.port.steer(
      botId,
      content,
      replyToId,
      requestId,
      device,
      ...rest(voiceCallId, viewing),
    );
  }
}
