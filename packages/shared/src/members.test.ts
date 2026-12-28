import { describe, expect, it } from 'vitest';
import { grantsHostAccess, parseUpdateMemberRequest } from './members.js';

const golemA = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const golemB = '11111111-2222-4333-8444-555555555555';

describe('member update request', () => {
  it('refuses an empty patch, an unknown permission, a duplicate, and an unknown key', () => {
    expect(parseUpdateMemberRequest({}).success).toBe(false);
    expect(parseUpdateMemberRequest({ permissions: ['settings.manage'] }).success).toBe(false);
    expect(parseUpdateMemberRequest({ permissions: ['golems.chat', 'golems.chat'] }).success).toBe(
      false,
    );
    expect(parseUpdateMemberRequest({ golemIds: [golemA, golemA] }).success).toBe(false);
    expect(parseUpdateMemberRequest({ name: 'Ana', owner: true }).success).toBe(false);
    expect(parseUpdateMemberRequest({ disabled: true, acknowledgeHostAccess: false }).success).toBe(
      false,
    );
  });

  it('accepts a permission list, shared golems, and the acknowledgement', () => {
    const parsed = parseUpdateMemberRequest({
      permissions: ['golems.chat', 'computers.control'],
      golemIds: [golemA],
      acknowledgeHostAccess: true,
    });
    expect(parsed.success).toBe(true);
  });
});

describe('grantsHostAccess', () => {
  const none = { permissions: [], golemIds: [] };

  it('is true when a host-equivalent permission is added', () => {
    expect(grantsHostAccess(none, { permissions: ['golems.chat'], golemIds: [] })).toBe(true);
    expect(grantsHostAccess(none, { permissions: ['agents.manage'], golemIds: [] })).toBe(true);
  });

  it('is false for computer control alone, a removal, or an unchanged list', () => {
    expect(grantsHostAccess(none, { permissions: ['computers.control'], golemIds: [] })).toBe(
      false,
    );
    const chat = { permissions: ['golems.chat'] as const, golemIds: [golemA] };
    expect(grantsHostAccess(chat, none)).toBe(false);
    expect(grantsHostAccess(chat, { permissions: ['golems.chat'], golemIds: [golemA] })).toBe(
      false,
    );
  });

  it('is true when a new golem is shared with a member who can use golems', () => {
    const chat = { permissions: ['golems.chat'] as const, golemIds: [golemA] };
    expect(
      grantsHostAccess(chat, { permissions: ['golems.chat'], golemIds: [golemA, golemB] }),
    ).toBe(true);
    expect(grantsHostAccess(none, { permissions: [], golemIds: [golemB] })).toBe(false);
  });
});
