import type { Approval, ApprovalDecisionName } from '@fauve/shared';

export type ApprovalOutcome =
  | { ok: true; approval: Approval; createRule: boolean }
  | { ok: false; reason: 'not_pending' | 'expired'; approval: Approval };

const oneShotActions = new Set([
  'agent_tool_execute',
  'agent_tool_coder_execute',
  'agent_tool_delete',
  'agent_tool_other',
  'memory_note',
  'bot_create',
  'bot_delete',
  'channel_delete',
  'medic_admin',
  'board_coder',
  'agenda_invite',
  'plugin_proposal',
  'app_settings',
  'mcp_add',
  'bot_update',
  'agent_browser_navigate',
  'agent_browser_click',
  'agent_browser_type',
  'agent_browser_screenshot',
  'agent_browser_reclaim',
  'agent_computer_screenshot',
  'agent_computer_click',
  'agent_computer_move',
  'agent_computer_type',
  'agent_computer_key',
  'agent_computer_scroll',
]);

const ownerOnlyApprovalActions: ReadonlySet<string> = new Set([
  'board_coder',
  'plugin_proposal',
  'agenda_invite',
  'app_settings',
  'agent_browser_reclaim',
  'bot_delete',
  'channel_delete',
  'medic_admin',
  'bot_create',
  'bot_update',
  'shared_write',
  'skill_save',
  'skill_enable',
]);

export function isOwnerOnlyApprovalAction(action: string): boolean {
  return ownerOnlyApprovalActions.has(action) || action.startsWith('agent_tool_coder_');
}

export function allowsRule(action: string): boolean {
  return !oneShotActions.has(action);
}

function isDue(approval: Approval, now: Date): boolean {
  return now.getTime() >= Date.parse(approval.expiresAt);
}

function expired(approval: Approval, now: Date): Approval {
  return { ...approval, status: 'expired', decidedAt: now.toISOString() };
}

export function expirePending(approval: Approval, now: Date): Approval | null {
  if (approval.status !== 'pending' || !isDue(approval, now)) {
    return null;
  }
  return expired(approval, now);
}

export function applyApprovalDecision(
  approval: Approval,
  decision: ApprovalDecisionName,
  now: Date,
): ApprovalOutcome {
  if (approval.status !== 'pending') {
    return { ok: false, reason: 'not_pending', approval };
  }
  if (isDue(approval, now)) {
    return { ok: false, reason: 'expired', approval: expired(approval, now) };
  }
  const status = decision === 'deny' ? 'denied' : 'approved';
  return {
    ok: true,
    createRule: decision === 'always_allow' && allowsRule(approval.action),
    approval: { ...approval, status, decidedAt: now.toISOString() },
  };
}
