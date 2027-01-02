import type {
  Approval,
  CallExcerpts,
  ChatMessage,
  DeviceDescriptor,
  OwnerFile,
  Place,
  RequestReceipt,
  ServerEvent,
} from '@fauve/shared';
import type { WorkSource } from '../rules/work-activity';
import type { Observable } from 'rxjs';

export type ChatTurnSnapshot = {
  messages: ChatMessage[];
  receipts?: readonly RequestReceipt[];
  /** Rows from this request only. The snapshot also includes unrelated history. */
  requestMessageIds?: readonly string[];
  pendingApproval: Approval | null;
  pendingApprovals?: readonly Approval[];
  settledApprovalIds?: readonly string[];
  streaming?: boolean;
  draftId?: string | null;
  status?: string | null;
  source?: WorkSource;
  done?: true;
  notify?: boolean;
};

export type VoiceDelivery =
  | {
      callId: string;
      event: (event: ServerEvent) => void;
    }
  | { callId: string; followUp: CallExcerpts; event?: never };

export abstract class SendMessagePort {
  abstract send(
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
  ): Observable<ChatTurnSnapshot>;

  abstract steer(
    botId: string,
    content: string,
    replyToId: string | undefined,
    requestId: string,
    device?: DeviceDescriptor,
    voiceCallId?: string,
    viewing?: Place,
  ): Observable<ChatMessage | null>;
}
