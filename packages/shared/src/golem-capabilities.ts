export const golemCapabilities = ['bots', 'browser', 'computer', 'board'] as const;
export const retiredGolemCapabilities: readonly string[] = ['tab'];
export type GolemCapability = (typeof golemCapabilities)[number];

export const defaultGolemCapabilities: readonly GolemCapability[] = ['bots'];

export const golemCapabilityLabels: Readonly<Record<GolemCapability, string>> = {
  bots: 'Other agents',
  browser: 'Its own browser',
  computer: "Owner's computers",
  board: 'Boards',
};

export const golemCapabilityHints: Readonly<Record<GolemCapability, string>> = {
  bots: 'Ask another agent with ask_bot and recall its closed sessions',
  browser: 'Open, read, and click web pages in a headless browser on the host',
  computer: 'See and use your Mac and the host computer',
  board: 'Read, add and move board cards and link GitHub pull requests',
};

export function isGolemCapability(value: unknown): value is GolemCapability {
  return typeof value === 'string' && (golemCapabilities as readonly string[]).includes(value);
}

export function normalizeGolemCapabilities(values: readonly unknown[]): GolemCapability[] {
  return golemCapabilities.filter((capability) => values.includes(capability));
}

export function hasGolemCapability(
  bot: { readonly capabilities: readonly GolemCapability[] },
  capability: GolemCapability,
): boolean {
  return bot.capabilities.includes(capability);
}
