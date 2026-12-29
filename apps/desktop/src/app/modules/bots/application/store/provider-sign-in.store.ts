import { Store } from 'flurryx';
import type { ProviderSignIn } from '@/modules/bots/application/facades/provider-sign-in.facade';

interface ProviderSignInStoreConfig {
  SIGN_IN: ProviderSignIn;
}

export const ProviderSignInStore = Store.for<ProviderSignInStoreConfig>().build({
  historyLimit: 0,
});
