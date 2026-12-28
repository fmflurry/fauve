export class GatewayRequestError extends Error {
  readonly code: string;
  readonly agent?: string;

  constructor(code: string, message: string, agent?: string) {
    super(message);
    this.name = 'GatewayRequestError';
    this.code = code;
    this.agent = agent;
  }
}
