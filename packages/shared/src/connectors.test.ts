import { describe, expect, it } from 'vitest';
import {
  connectorIds,
  office365ServerName,
  parseConnectorList,
  parseConnectorToggle,
  parseOffice365SignIn,
  type ConnectorList,
} from './connectors.js';

const list: ConnectorList = {
  hostDevice: true,
  connectors: [
    {
      id: 'apple-apps',
      name: 'Apple apps',
      summary: 'Mail, Calendar, and Messages on the host Mac, for every golem.',
      serverName: 'apple-apps',
      enabled: false,
      available: true,
      unavailable: null,
      hostOnly: true,
      signIn: null,
    },
    {
      id: 'office365',
      name: 'Microsoft 365',
      summary: 'Outlook mail, calendar, contacts, and OneDrive for every golem.',
      serverName: office365ServerName,
      enabled: true,
      available: true,
      unavailable: null,
      hostOnly: false,
      signIn: {
        state: 'signed-in',
        account: 'camille@contoso.com',
        verificationUrl: null,
        userCode: null,
        message: null,
        checkedAt: '2026-11-16T10:00:00.000Z',
      },
    },
  ],
};

describe('connectorIds', () => {
  it('offers Apple apps and Microsoft 365, and the Microsoft server name is office365', () => {
    expect(connectorIds).toEqual(['apple-apps', 'office365']);
    expect(office365ServerName).toBe('office365');
  });
});

describe('parseConnectorList', () => {
  it('accepts the list every paired client reads', () => {
    const parsed = parseConnectorList(list);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.connectors[1]?.signIn?.account).toBe('camille@contoso.com');
  });

  it('refuses an unknown connector, a missing host flag, and an unnamed server', () => {
    const unknown = structuredClone(list) as { connectors: { id: string }[] };
    unknown.connectors[0]!.id = 'google-workspace';
    expect(parseConnectorList(unknown).success).toBe(false);

    const { hostDevice: _host, ...withoutHost } = list;
    expect(parseConnectorList(withoutHost).success).toBe(false);

    const unnamed = structuredClone(list);
    unnamed.connectors[0]!.serverName = '';
    expect(parseConnectorList(unnamed).success).toBe(false);
  });

  it('refuses an Office 365 sign-in whose state no client knows', () => {
    const broken = structuredClone(list) as {
      connectors: { id: string; signIn: { state: string } }[];
    };
    broken.connectors[1]!.signIn.state = 'waiting-for-magic';
    expect(parseConnectorList(broken).success).toBe(false);
  });
});

describe('parseConnectorToggle', () => {
  it('takes exactly an enabled flag', () => {
    expect(parseConnectorToggle({ enabled: true }).success).toBe(true);
    expect(parseConnectorToggle({ enabled: 'yes' }).success).toBe(false);
    expect(parseConnectorToggle({ enabled: true, extra: 1 }).success).toBe(false);
  });
});

describe('parseOffice365SignIn', () => {
  it('accepts the pending answer with the device code the card shows', () => {
    const parsed = parseOffice365SignIn({
      state: 'pending',
      account: null,
      verificationUrl: 'https://login.microsoft.com/device',
      userCode: 'GUF8SQ3N7',
      message: null,
      checkedAt: '2026-11-16T10:00:00.000Z',
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.userCode).toBe('GUF8SQ3N7');
  });

  it('accepts an account and the sentence for a failed sign-in', () => {
    const parsed = parseOffice365SignIn({
      state: 'failed',
      account: null,
      verificationUrl: null,
      userCode: null,
      message: 'The sign-in code expired before it was used.',
      checkedAt: '2026-11-16T10:00:00.000Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses a state no client knows and a missing field', () => {
    expect(
      parseOffice365SignIn({
        state: 'signing-in',
        account: null,
        verificationUrl: null,
        userCode: null,
        message: null,
        checkedAt: null,
      }).success,
    ).toBe(false);
    expect(parseOffice365SignIn({ state: 'signed-out' }).success).toBe(false);
  });
});
