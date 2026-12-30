import type { PushSubscriptionRequest, PushTarget } from '@fauve/shared';

export abstract class BrowserPushPort {
  abstract supported(): boolean;
  abstract granted(): boolean;
  abstract requestPermission(): Promise<boolean>;
  abstract subscribe(publicKey: string): Promise<PushSubscriptionRequest>;
  abstract launchBot(): string | null;
  abstract onTap(handler: (botId: string | null, target?: PushTarget) => void): () => void;
}
