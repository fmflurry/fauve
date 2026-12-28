export function mcpAllowActions(
  ruleAction: string,
  legacyServer: string | null,
): readonly string[] {
  if (!ruleAction.startsWith('mcp:')) {
    return [ruleAction];
  }
  const server = ruleAction.slice('mcp:'.length).split('.')[0] ?? '';
  if (legacyServer !== null && server === legacyServer) {
    return [ruleAction, 'mcp_call'];
  }
  return [ruleAction];
}
