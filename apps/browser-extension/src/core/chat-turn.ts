import type { Approval, ChatMessage, ServerEvent } from '@fauve/shared';

export type Transcript = {
  readonly messages: readonly ChatMessage[];
  readonly pending: { readonly requestId: string; readonly content: string } | null;
  readonly draft: string;
  readonly status: string | null;
  readonly approval: Approval | null;
  readonly error: string | null;
  readonly streaming: boolean;
  readonly acknowledged: boolean;
};

export const emptyTranscript: Transcript = {
  messages: [],
  pending: null,
  draft: '',
  status: null,
  approval: null,
  error: null,
  streaming: false,
  acknowledged: false,
};

function withRow(messages: readonly ChatMessage[], row: ChatMessage): readonly ChatMessage[] {
  return messages.some((known) => known.id === row.id) ? messages : [...messages, row];
}

export function loadHistory(state: Transcript, messages: readonly ChatMessage[]): Transcript {
  const ordered = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { ...state, messages: ordered };
}

export function startTurn(state: Transcript, requestId: string, content: string): Transcript {
  return {
    ...state,
    pending: { requestId, content },
    draft: '',
    status: null,
    approval: null,
    error: null,
    streaming: true,
    acknowledged: false,
  };
}

export function applyChatEvent(state: Transcript, event: ServerEvent): Transcript {
  switch (event.type) {
    case 'chat.ack':
      return {
        ...state,
        pending: null,
        acknowledged: true,
        messages: withRow(state.messages, event.userMessage),
      };
    case 'chat.status':
      return { ...state, status: event.status };
    case 'chat.delta':
      return { ...state, draft: state.draft + event.delta };
    case 'chat.message':
      return { ...state, draft: '', messages: withRow(state.messages, event.message) };
    case 'chat.done':
      return {
        ...state,
        draft: '',
        status: null,
        approval: null,
        streaming: false,
        messages: withRow(state.messages, event.assistantMessage),
      };
    case 'chat.error':
      return {
        ...state,
        pending: null,
        draft: '',
        status: null,
        approval: null,
        streaming: false,
        error: event.message,
      };
    case 'approval.required':
      return { ...state, approval: event.approval };
    case 'approval.settled':
      return state.approval?.id === event.approvalId ? { ...state, approval: null } : state;
    case 'chat.routed':
      return {
        ...state,
        draft: '',
        approval: null,
        streaming: event.sessionId === null,
        status: event.sessionId === null ? state.status : `Sent to the session "${event.title}"`,
      };
    case 'chat.route_choice':
      return {
        ...state,
        streaming: false,
        status: null,
        error: 'The agent asks which session this is for. Pick it in Fauve.',
      };
    default:
      return state;
  }
}

export function endTurn(state: Transcript, error: string | null): Transcript {
  return {
    ...state,
    pending: state.acknowledged ? null : state.pending,
    draft: '',
    status: null,
    approval: null,
    streaming: false,
    error: error ?? state.error,
  };
}

export function resolveApproval(state: Transcript, approvalId?: string): Transcript {
  if (approvalId !== undefined && state.approval?.id !== approvalId) {
    return state;
  }
  return { ...state, approval: null };
}

export function syncPendingApproval(state: Transcript, approval: Approval | null): Transcript {
  return { ...state, approval };
}

export function runningPreview(state: Transcript): string | null {
  if (!state.streaming) {
    return null;
  }
  const sent =
    state.pending?.content ??
    [...state.messages].reverse().find((message) => message.role === 'user')?.content ??
    '';
  const line = sent.replace(/\s+/g, ' ').trim();
  if (line.length === 0) {
    return null;
  }
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}
