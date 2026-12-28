import { useState, type FormEvent } from 'react';
import { defaultGatewayUrl, gatewayOriginPattern, normalizeGatewayUrl } from '../core/gateway-url';
import { redeemPairingCode } from '../core/pairing';
import { writeSession, type GatewaySession, type StorageArea } from '../core/session-store';

type Props = {
  readonly storage: StorageArea;
  readonly onPaired: (session: GatewaySession) => void;
};

export function PairingScreen({ storage, onPaired }: Props) {
  const [url, setUrl] = useState(defaultGatewayUrl);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    let baseUrl: string;
    try {
      baseUrl = normalizeGatewayUrl(url);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'This is not a gateway address');
      return;
    }
    setBusy(true);
    setError(null);
    const granted = chrome.permissions.request({ origins: [gatewayOriginPattern(baseUrl)] });
    void granted
      .then(async (allowed) => {
        if (!allowed) {
          throw new Error('Fauve needs access to the gateway address to talk to it');
        }
        const session = await redeemPairingCode((input, init) => fetch(input, init), baseUrl, code);
        await writeSession(storage, session);
        setCode('');
        onPaired(session);
      })
      .catch((problem: unknown) => {
        setError(problem instanceof Error ? problem.message : 'Pairing failed');
      })
      .finally(() => setBusy(false));
  };

  return (
    <form className="pairing" onSubmit={submit}>
      <h1>Pair with your gateway</h1>
      <p className="muted">
        In Fauve on the host, open Settings › Server and press “Pair a phone”. Enter the gateway
        address and the one-time code it shows.
      </p>
      <label>
        Gateway address
        <input
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={defaultGatewayUrl}
          autoComplete="off"
          spellCheck={false}
          required
        />
      </label>
      <label>
        Pairing code
        <input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="ABCD2345"
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={12}
          required
        />
      </label>
      <button type="submit" className="primary" disabled={busy || code.trim().length === 0}>
        {busy ? 'Pairing…' : 'Pair'}
      </button>
      {error !== null && (
        <p className="status error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
