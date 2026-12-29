import { describe, expect, it } from 'vitest';
import type { MemberPermission } from '@fauve/shared';
import { authorizeRoute, type MemberAccess } from './authorization.js';

const shared = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const other = '11111111-2222-4333-8444-555555555555';

function member(permissions: MemberPermission[], golemIds: string[] = [shared]): MemberAccess {
  return {
    memberId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    owner: false,
    permissions: new Set(permissions),
    golemIds: new Set(golemIds),
  };
}

const owner: MemberAccess = {
  memberId: '00000000-0000-4000-8000-000000000002',
  owner: true,
  permissions: new Set(),
  golemIds: new Set(),
};

const allPermissions: MemberPermission[] = [
  'golems.chat',
  'golems.configure',
  'computers.control',
  'agents.manage',
];

describe('authorizeRoute', () => {
  it('lets the owner through every route, known or not', () => {
    expect(authorizeRoute(owner, 'POST', '/v1/members')).toEqual({ ok: true });
    expect(authorizeRoute(owner, 'PATCH', '/v1/settings')).toEqual({ ok: true });
    expect(authorizeRoute(owner, 'GET', '/v1/some-future-route')).toEqual({ ok: true });
  });

  it('gives a member with no permission only the routes every client needs', () => {
    const none = member([], []);
    for (const [method, path] of [
      ['GET', '/health'],
      ['GET', '/v1/me'],
      ['GET', '/v1/settings'],
      ['GET', '/v1/voice/kokoro'],
      ['GET', '/v1/bots'],
      ['GET', '/v1/events'],
      ['GET', '/v1/approvals'],
      ['POST', `/v1/devices/${other}/heartbeat`],
      ['GET', '/v1/computers'],
      ['POST', `/v1/computers/${other}/poll`],
      ['GET', '/v1/push/key'],
      ['POST', '/v1/push/subscriptions'],
    ] as const) {
      expect(authorizeRoute(none, method, path), `${method} ${path}`).toEqual({ ok: true });
    }
  });

  it('keeps owner routes closed to a member holding every permission', () => {
    const all = member(allPermissions);
    for (const [method, path] of [
      ['PATCH', '/v1/settings'],
      ['POST', '/v1/bots'],
      [`DELETE`, `/v1/bots/${shared}`],
      ['PUT', '/v1/layout'],
      ['GET', '/v1/members'],
      ['POST', '/v1/members'],
      ['PATCH', `/v1/members/${other}`],
      ['POST', '/v1/pairing'],
      ['GET', `/v1/pairing/${other}`],
      ['DELETE', `/v1/pairing/${other}`],
      ['GET', '/v1/devices'],
      ['DELETE', `/v1/devices/${other}`],
      ['GET', '/v1/plugins'],
      ['POST', '/v1/plugins'],
      ['GET', '/v1/plugins/catalog'],
      ['POST', '/v1/plugins/catalog'],
      ['POST', '/v1/plugins/draft'],
      ['GET', '/v1/plugins/shopping'],
      ['POST', '/v1/plugins/shopping'],
      ['GET', '/v1/connectors'],
      ['PUT', '/v1/connectors/office365'],
      ['POST', '/v1/apple-apps'],
      ['PUT', '/v1/agents/opencode/sign-ins/go'],
      ['GET', '/v1/agents/opencode/sign-ins'],
      ['GET', '/v1/voice/models'],
      ['GET', '/v1/voice/settings'],
      ['PUT', '/v1/voice/settings'],
      ['POST', `/v1/bots/${shared}/live-voice`],
      ['POST', '/v1/voice/install'],
      ['POST', '/v1/voice/kokoro/install'],
      ['GET', '/v1/providers/usage'],
      ['GET', '/v1/shared'],
      ['PUT', '/v1/shared/memory'],
      ['GET', '/v1/skills'],
      ['PUT', `/v1/skills/${other}`],
      ['GET', '/v1/mcp-servers'],
      ['PUT', '/v1/mcp/bridge'],
      ['POST', `/v1/hooks/${other}`],
      ['GET', '/v1/tailscale'],
      ['GET', '/v1/some-future-route'],
      ['DELETE', '/v1/bots'],
      ['GET', `/v1/bots/${shared}/shared-mcp-servers`],
      ['PUT', `/v1/bots/${shared}/shared-mcp-servers/${other}`],
      ['POST', `/v1/bots/${shared}/browser/sign-in`],
      ['POST', `/v1/bots/${shared}/browser/sign-in-done`],
    ] as const) {
      expect(authorizeRoute(all, method, path), `${method} ${path}`).toEqual({
        ok: false,
        status: 403,
      });
    }
  });

  it('opens reading and chatting with a shared golem only with golems.chat', () => {
    const chat = member(['golems.chat']);
    const none = member([]);
    for (const [method, path] of [
      ['GET', `/v1/bots/${shared}`],
      ['GET', `/v1/bots/${shared}/messages`],
      ['POST', `/v1/bots/${shared}/messages`],
      ['POST', `/v1/bots/${shared}/steer`],
      ['GET', `/v1/bots/${shared}/turns`],
      ['POST', `/v1/bots/${shared}/turns/${other}/stop`],
      ['GET', `/v1/bots/${shared}/context`],
      ['PATCH', `/v1/bots/${shared}/messages/${other}`],
      ['GET', `/v1/bots/${shared}/routines`],
      ['GET', `/v1/bots/${shared}/memory`],
      ['GET', `/v1/bots/${shared}/workspace/file`],
      ['GET', '/v1/search'],
      ['GET', '/v1/recap'],
      ['POST', '/v1/voice/transcribe'],
      ['POST', '/v1/voice/warm'],
      ['POST', '/v1/voice/synthesize'],
      ['POST', `/v1/bots/${shared}/companion`],
    ] as const) {
      expect(authorizeRoute(chat, method, path), `${method} ${path}`).toEqual({ ok: true });
      expect(authorizeRoute(none, method, path), `${method} ${path}`).toEqual({
        ok: false,
        status: 403,
      });
    }
  });

  it('answers 404 for a golem not shared with the member, whatever it holds', () => {
    const all = member(allPermissions);
    expect(authorizeRoute(all, 'GET', `/v1/bots/${other}`)).toEqual({ ok: false, status: 404 });
    expect(authorizeRoute(all, 'POST', `/v1/bots/${other}/messages`)).toEqual({
      ok: false,
      status: 404,
    });
    expect(authorizeRoute(all, 'PATCH', `/v1/bots/${other}`)).toEqual({ ok: false, status: 404 });
    expect(authorizeRoute(all, 'GET', `/v1/bots/%E0%A4%A/messages`)).toEqual({
      ok: false,
      status: 404,
    });
  });

  it('needs golems.configure to change a shared golem or drive its browser', () => {
    const chat = member(['golems.chat']);
    const configure = member(['golems.chat', 'golems.configure']);
    for (const [method, path] of [
      ['PATCH', `/v1/bots/${shared}`],
      ['POST', `/v1/bots/${shared}/context/compact`],
      ['DELETE', `/v1/bots/${shared}/messages/${other}`],
      ['POST', `/v1/bots/${shared}/routines`],
      ['PATCH', `/v1/bots/${shared}/routines/${other}`],
      ['PUT', `/v1/bots/${shared}/memory`],
      ['PUT', `/v1/bots/${shared}/workspace/file`],
      ['PUT', `/v1/bots/${shared}/skills/${other}`],
      ['PUT', `/v1/bots/${shared}/mcp-servers/${other}`],
      ['GET', `/v1/bots/${shared}/browser`],
      ['GET', `/v1/bots/${shared}/browser/live`],
      ['POST', `/v1/bots/${shared}/browser/takeover`],
      ['POST', `/v1/bots/${shared}/browser/input`],
      ['POST', `/v1/bots/${shared}/browser/copy`],
    ] as const) {
      expect(authorizeRoute(chat, method, path), `${method} ${path}`).toEqual({
        ok: false,
        status: 403,
      });
      expect(authorizeRoute(configure, method, path), `${method} ${path}`).toEqual({ ok: true });
    }
  });

  it('needs computers.control to act on a computer, and agents.manage to install an agent', () => {
    expect(authorizeRoute(member([]), 'POST', `/v1/computers/${other}/actions`)).toEqual({
      ok: false,
      status: 403,
    });
    expect(
      authorizeRoute(member(['computers.control']), 'POST', `/v1/computers/${other}/actions`),
    ).toEqual({ ok: true });
    expect(authorizeRoute(member([]), 'POST', '/v1/agents/claude/install')).toEqual({
      ok: false,
      status: 403,
    });
    expect(authorizeRoute(member(['agents.manage']), 'POST', '/v1/agents/claude/install')).toEqual({
      ok: true,
    });
  });

  it('does not let a trailing slash or a method change slip past a rule', () => {
    const chat = member(['golems.chat']);
    expect(authorizeRoute(chat, 'GET', `/v1/bots/${shared}/`)).toEqual({ ok: false, status: 403 });
    expect(authorizeRoute(chat, 'DELETE', `/v1/bots/${shared}/messages`)).toEqual({
      ok: false,
      status: 403,
    });
    expect(authorizeRoute(chat, 'PUT', '/v1/me')).toEqual({ ok: false, status: 403 });
  });
});
