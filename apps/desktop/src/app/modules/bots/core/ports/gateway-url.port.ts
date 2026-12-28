export abstract class GatewayUrlPort {
  abstract current(): string;
  abstract token(): string;
  abstract prepare(): Promise<void>;
}
