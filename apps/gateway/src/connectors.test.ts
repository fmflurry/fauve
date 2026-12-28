import { describe, expect, it } from 'vitest';
import type { Office365SignIn } from '@fauve/shared';
import { office365Server } from './office365.js';
import { connectorDefinitions, connectorList, findConnector } from './connectors.js';
import { appleAppsServer } from './mac-automation.js';

describe('connectorDefinitions', () => {
  it('offers Microsoft 365 on every host, and Apple apps only where the gateway can ask macOS', () => {
    const onMac = connectorDefinitions({ appleAppsServer });
    expect(onMac.map((entry) => entry.id)).toEqual(['apple-apps', 'office365']);
    expect(onMac[0]).toMatchObject({
      serverName: 'apple-apps',
      hostOnly: true,
      unavailable: null,
    });
    expect(onMac[0]?.server?.().name).toBe('apple-apps');
    expect(onMac[1]).toMatchObject({
      serverName: 'office365',
      hostOnly: false,
      unavailable: null,
    });
    expect(onMac[1]?.server?.()).toEqual(office365Server());

    const offMac = connectorDefinitions({});
    expect(offMac[0]).toMatchObject({ server: null });
    expect(offMac[0]?.unavailable).toContain('does not run on a Mac');
    expect(offMac[1]?.server).not.toBeNull();
  });

  it('finds a connector by id and nothing for an unknown one', () => {
    const definitions = connectorDefinitions({ appleAppsServer });
    expect(findConnector(definitions, 'office365')?.name).toBe('Microsoft 365');
    expect(findConnector(definitions, 'google-workspace')).toBeNull();
  });
});

describe('connectorList', () => {
  it('marks each connector on from the saved server-wide servers', () => {
    const definitions = connectorDefinitions({ appleAppsServer });
    const list = connectorList(definitions, {
      enabledNames: new Set(['office365']),
      hostDevice: true,
      signIn: {
        state: 'signed-in',
        account: 'camille@contoso.com',
        verificationUrl: null,
        userCode: null,
        message: null,
        checkedAt: '2026-11-16T10:00:00.000Z',
      },
    });
    expect(list.hostDevice).toBe(true);
    expect(list.connectors.map((entry) => [entry.id, entry.enabled])).toEqual([
      ['apple-apps', false],
      ['office365', true],
    ]);
    expect(list.connectors[1]?.signIn?.account).toBe('camille@contoso.com');
    expect(list.connectors[0]?.signIn).toBeNull();
  });

  it('shows a saved row as off on a host that cannot offer the connector', () => {
    const list = connectorList(connectorDefinitions({}), {
      enabledNames: new Set(['apple-apps']),
      hostDevice: true,
      signIn: null,
    });
    expect(list.connectors[0]).toMatchObject({
      id: 'apple-apps',
      available: false,
      enabled: false,
    });
  });

  it('never sends a live device code to a client that is not the host', () => {
    const definitions = connectorDefinitions({ appleAppsServer });
    const pending: Office365SignIn = {
      state: 'pending',
      account: null,
      verificationUrl: 'https://login.microsoft.com/device',
      userCode: 'GUF8SQ3N7',
      message: null,
      checkedAt: '2026-11-16T10:00:00.000Z',
    };
    const state = { enabledNames: new Set(['office365']), signIn: pending };
    const phone = connectorList(definitions, { ...state, hostDevice: false });
    expect(phone.connectors[1]?.signIn).toMatchObject({
      state: 'pending',
      verificationUrl: null,
      userCode: null,
    });
    const host = connectorList(definitions, { ...state, hostDevice: true });
    expect(host.connectors[1]?.signIn).toMatchObject({
      verificationUrl: 'https://login.microsoft.com/device',
      userCode: 'GUF8SQ3N7',
    });
  });

  it('hides the sign-in of a connector this host cannot offer', () => {
    const list = connectorList(connectorDefinitions({}), {
      enabledNames: new Set(),
      hostDevice: false,
      signIn: {
        state: 'signed-out',
        account: null,
        verificationUrl: null,
        userCode: null,
        message: null,
        checkedAt: null,
      },
    });
    expect(list.connectors[0]).toMatchObject({ id: 'apple-apps', available: false });
    expect(list.connectors[1]?.signIn?.state).toBe('signed-out');
  });
});
