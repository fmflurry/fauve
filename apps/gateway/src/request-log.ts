export function formatAgentTurn(input: {
  botId: string | undefined;
  resumed: boolean;
  warm?: boolean;
  prepared?: boolean;
  startMs: number;
  sessionMs: number;
  firstWordMs: number | null;
  setupMs?: number;
  trigger?: string;
  toolsBeforeText?: number;
  totalMs: number;
  steps: number;
  contextTokens: number | null;
}): string {
  const ms = (value: number): string =>
    `${Number.isFinite(value) && value >= 0 ? Math.round(value) : 0}ms`;
  const bot = input.botId !== undefined && input.botId.length > 0 ? input.botId : 'unknown';
  return [
    `agent turn: bot=${bot}`,
    `session=${input.warm === true ? 'warm' : input.resumed ? 'resumed' : 'new'}`,
    `start=${ms(input.startMs)}`,
    `open=${ms(input.sessionMs)}`,
    `first=${input.firstWordMs === null ? 'none' : ms(input.firstWordMs)}`,
    `total=${ms(input.totalMs)}`,
    `steps=${input.steps}`,
    `context=${input.contextTokens ?? 'unknown'}`,
    ...(input.prepared ? ['prepared=true'] : []),
    ...(input.trigger ? [`trigger=${input.trigger}`] : []),
    ...(input.setupMs === undefined ? [] : [`setup=${ms(input.setupMs)}`]),
    ...(input.toolsBeforeText === undefined ? [] : [`tools_before_text=${input.toolsBeforeText}`]),
  ]
    .join(' ')
    .replace(/[\r\n]/g, '');
}

export function formatGatewayRequest(input: {
  method: string | undefined;
  path: string;
  status: number;
  peer: string | undefined;
  durationMs: number;
}): string {
  const method = input.method !== undefined && input.method.length > 0 ? input.method : 'GET';
  const route = input.path.split('?')[0] || '/';
  const peer = input.peer !== undefined && input.peer.length > 0 ? input.peer : 'unknown';
  const duration =
    Number.isFinite(input.durationMs) && input.durationMs >= 0 ? Math.round(input.durationMs) : 0;
  return `${method} ${route} ${input.status} ${peer} ${duration}ms`.replace(/[\r\n]/g, '');
}
