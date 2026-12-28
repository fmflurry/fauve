import { useCallback, useEffect, useMemo, useState } from 'react';
import { connectGateway } from '../core/gateway-client';
import { gatewayOriginPattern } from '../core/gateway-url';
import { forgetSession, readSession, type GatewaySession } from '../core/session-store';
import { chromeStorage } from './chrome-storage';
import { ChatScreen } from './ChatScreen';
import { PairingScreen } from './PairingScreen';

const local = chromeStorage(chrome.storage.local);

export function App() {
  const [session, setSession] = useState<GatewaySession | null | undefined>(undefined);

  useEffect(() => {
    void readSession(local).then(setSession, () => setSession(null));
  }, []);

  const forgotten = useCallback(() => setSession(null), []);

  const client = useMemo(
    () =>
      session
        ? connectGateway(session, (input, init) => fetch(input, init), local, forgotten)
        : null,
    [session, forgotten],
  );

  const forget = useCallback(async () => {
    const pattern = session ? gatewayOriginPattern(session.baseUrl) : null;
    await forgetSession(local);
    if (pattern !== null) {
      await chrome.permissions.remove({ origins: [pattern] }).catch(() => false);
    }
    setSession(null);
  }, [session]);

  if (session === undefined) {
    return <p className="muted center">Loading…</p>;
  }
  if (session === null || client === null) {
    return <PairingScreen storage={local} onPaired={setSession} />;
  }
  return <ChatScreen client={client} session={session} storage={local} onForget={forget} />;
}
