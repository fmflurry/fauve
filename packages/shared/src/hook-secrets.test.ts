import { describe, expect, it } from 'vitest';
import {
  hookSecretPattern,
  hookSignatureHeaders,
  parseCreatedRoutine,
  parseCreateRoutineRequest,
  parseHookSecretIssued,
  parseRotateHookSecretRequest,
  parseRoutine,
} from './protocol.js';
import { hookSecretName, hookSecretPrefix, parseSecretView, secretNamePattern } from './secrets.js';

const routineId = '11111111-2222-4333-8444-555555555555';
const routine = {
  id: routineId,
  botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Teams',
  kind: 'webhook',
  schedule: null,
  prompt: 'answer',
  quiet: true,
  hookPath: `/v1/hooks/${routineId}`,
  createdAt: '2026-12-01T10:00:00.000Z',
  nextRunAt: null,
};
const secret = 'whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

describe('webhook secrets (ADR 0199)', () => {
  it("names a routine's vault entry so the vault takes the name", () => {
    expect(hookSecretName(routineId)).toBe('WEBHOOK_SECRET_11111111222243338444555555555555');
    expect(hookSecretName(routineId).startsWith(hookSecretPrefix)).toBe(true);
    expect(secretNamePattern.test(hookSecretName(routineId))).toBe(true);
  });

  it('takes a generated or a sender secret, and refuses a short or spaced one', () => {
    expect(hookSecretPattern.test(secret)).toBe(true);
    expect(hookSecretPattern.test('x'.repeat(24))).toBe(true);
    expect(hookSecretPattern.test('x'.repeat(23))).toBe(false);
    expect(hookSecretPattern.test('x'.repeat(257))).toBe(false);
    expect(hookSecretPattern.test(`${'x'.repeat(24)} y`)).toBe(false);
  });

  it('reads the signed flag, absent from an older gateway', () => {
    expect(parseRoutine({ ...routine, signed: true }).success).toBe(true);
    expect(parseRoutine(routine).success).toBe(true);
  });

  it('carries the secret only on the create answer and the renewal answer', () => {
    expect(parseCreatedRoutine({ ...routine, signed: true, secret })).toMatchObject({
      success: true,
      data: { secret },
    });
    expect(parseHookSecretIssued({ secret })).toEqual({ success: true, data: { secret } });
    expect(parseHookSecretIssued({}).success).toBe(false);
  });

  it('lets a create or a renewal bring the sender secret', () => {
    expect(
      parseCreateRoutineRequest({ name: 'T', kind: 'webhook', prompt: 'p', secret }).success,
    ).toBe(true);
    expect(parseRotateHookSecretRequest({}).success).toBe(true);
    expect(parseRotateHookSecretRequest({ secret }).success).toBe(true);
    expect(parseRotateHookSecretRequest({ secret: 'short' }).success).toBe(false);
    expect(parseRotateHookSecretRequest({ secret, extra: 1 }).success).toBe(false);
  });

  it('marks a vault entry that belongs to a routine', () => {
    const view = {
      name: hookSecretName(routineId),
      allGolems: false,
      botIds: [routine.botId],
      updatedAt: routine.createdAt,
      routineId,
    };
    expect(parseSecretView(view).success).toBe(true);
  });

  it('names the three signature headers in lower case', () => {
    expect(Object.values(hookSignatureHeaders)).toEqual([
      'x-fauve-timestamp',
      'x-fauve-delivery-id',
      'x-fauve-signature',
    ]);
  });
});
