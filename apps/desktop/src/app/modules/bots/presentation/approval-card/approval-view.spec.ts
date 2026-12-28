import type { Approval } from '@fauve/shared';
import { approvalView } from '@/modules/bots/presentation/approval-card/approval-view';

const approval: Approval = {
  id: 'cccccccc-dddd-4eee-8fff-111111111111',
  botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  action: 'write_file',
  riskLevel: 'medium',
  argsSummary: 'write_file notes/hello.txt (5 bytes)',
  status: 'pending',
  createdAt: '2026-11-03T21:00:00.000Z',
  expiresAt: '2026-11-03T21:05:00.000Z',
  decidedAt: null,
};

describe('approvalView label', () => {
  it('names a plain action by its request', () => {
    expect(approvalView(approval).label).toBe('write_file notes/hello.txt (5 bytes)');
  });

  it('tells two memory notes apart by their words, not only by the marker line', () => {
    const tea = approvalView({
      ...approval,
      action: 'memory_note',
      argsSummary: 'memory_note:\n[this golem] Prefers tea.',
    });
    const ships = approvalView({
      ...approval,
      action: 'memory_note',
      argsSummary: 'memory_note:\n[all golems] Ships on Fridays.',
    });
    expect(tea.label).not.toBe(ships.label);
    expect(tea.label).toBe('memory_note: [this golem] Prefers tea.');
    expect(ships.label).toBe('memory_note: [all golems] Ships on Fridays.');
  });

  it('tells two agent tool calls of the same kind apart by their whole call line', () => {
    const edit = approvalView({
      ...approval,
      action: 'agent_tool_edit',
      argsSummary: 'agent_tool_edit: Edit notes/a.md (notes/a.md)',
    });
    const other = approvalView({
      ...approval,
      action: 'agent_tool_edit',
      argsSummary: 'agent_tool_edit: Edit notes/b.md (notes/b.md)',
    });
    expect(edit.what).toBe(other.what);
    expect(edit.label).toBe('Edit notes/a.md (notes/a.md)');
    expect(other.label).toBe('Edit notes/b.md (notes/b.md)');
    expect(edit.label).not.toBe(other.label);
  });

  it('tells two calls of one MCP tool apart by their arguments', () => {
    const first = approvalView({
      ...approval,
      action: 'mcp:icloud.mail_send',
      argsSummary: 'to: ana@example.com',
    });
    const second = approvalView({
      ...approval,
      action: 'mcp:icloud.mail_send',
      argsSummary: 'to: bo@example.com',
    });
    expect(first.label).not.toBe(second.label);
    expect(first.label.startsWith('icloud.mail_send: ')).toBe(true);
  });

  it('falls back to the card title when a request has no words to name it', () => {
    const view = approvalView({ ...approval, action: 'write_file', argsSummary: '  \n  ' });
    expect(view.label).toBe('Write file');
  });

  it('cuts a long request by code point, never leaving half an emoji', () => {
    const view = approvalView({ ...approval, argsSummary: '🌱'.repeat(100) });
    expect(view.label.endsWith('…')).toBe(true);
    expect([...view.label].length).toBe(81);
    expect(view.label).not.toContain('\uFFFD');
  });
});
