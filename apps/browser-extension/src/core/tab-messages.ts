import { parseTabAnswer, parseTabCommand, type TabAnswer, type TabCommand } from '@fauve/shared';

export const tabRunMessage = 'fauve-tab-run';
export const tabHoldMessage = 'fauve-tab-hold';

export const tabHoldMs = 15_000;
export const holdEveryMs = 5_000;

export type TabRunRequest = {
  readonly kind: typeof tabRunMessage;
  readonly command: TabCommand;
  readonly origin: string | null;
};

export type TabRunOrder = { readonly command: TabCommand; readonly origin: string | null };

export function tabRunRequest(command: TabCommand, origin: string | null = null): TabRunRequest {
  return { kind: tabRunMessage, command, origin };
}

export function tabHoldRequest(): { readonly kind: typeof tabHoldMessage } {
  return { kind: tabHoldMessage };
}

export function isTabHoldRequest(value: unknown): boolean {
  return (
    typeof value === 'object' && value !== null && Reflect.get(value, 'kind') === tabHoldMessage
  );
}

export function readTabRunRequest(value: unknown): TabRunOrder | null {
  if (typeof value !== 'object' || value === null || Reflect.get(value, 'kind') !== tabRunMessage) {
    return null;
  }
  const parsed = parseTabCommand(Reflect.get(value, 'command'));
  const origin: unknown = Reflect.get(value, 'origin');
  if (!parsed.success || (origin !== null && origin !== undefined && typeof origin !== 'string')) {
    return null;
  }
  return { command: parsed.data, origin: typeof origin === 'string' ? origin : null };
}

export function readTabRunAnswer(value: unknown): TabAnswer {
  const parsed = parseTabAnswer(value);
  return parsed.success
    ? parsed.data
    : { ok: false, code: 'failed', error: 'The extension could not run the command.' };
}

export type TabRunReply = { readonly answer: TabAnswer; readonly secretField: boolean | null };

export function readTabRunReply(value: unknown): TabRunReply {
  const record = typeof value === 'object' && value !== null ? value : {};
  const secretField: unknown = Reflect.get(record, 'secretField');
  return {
    answer: readTabRunAnswer(Reflect.get(record, 'answer')),
    secretField: typeof secretField === 'boolean' ? secretField : null,
  };
}

export const captureVisibleMessage = 'fauve-capture-visible';

export type CaptureAnswer =
  { readonly ok: true; readonly dataUrl: string } | { readonly ok: false; readonly error: string };

export function isCaptureRequest(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    Reflect.get(value, 'kind') === captureVisibleMessage
  );
}

export function readCaptureAnswer(value: unknown): CaptureAnswer {
  if (typeof value === 'object' && value !== null) {
    const dataUrl = Reflect.get(value, 'dataUrl');
    if (Reflect.get(value, 'ok') === true && typeof dataUrl === 'string') {
      return { ok: true, dataUrl };
    }
    const error = Reflect.get(value, 'error');
    if (typeof error === 'string') {
      return { ok: false, error: error.slice(0, 300) };
    }
  }
  return { ok: false, error: 'The tab could not be captured.' };
}
