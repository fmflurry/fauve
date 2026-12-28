import {
  appleAppsServerName,
  office365ServerName,
  type ConnectorId,
  type ConnectorList,
  type ConnectorView,
  type McpServer,
  type Office365SignIn,
} from '@fauve/shared';
import { office365Server } from './office365.js';

export interface ConnectorDefinition {
  readonly id: ConnectorId;
  readonly name: string;
  readonly summary: string;
  readonly serverName: string;
  readonly hostOnly: boolean;
  readonly server: (() => McpServer) | null;
  readonly unavailable: string | null;
}

export function connectorDefinitions(options: {
  appleAppsServer?: () => McpServer;
}): ConnectorDefinition[] {
  const apple = options.appleAppsServer ?? null;
  return [
    {
      id: 'apple-apps',
      name: 'Apple apps',
      summary:
        'Mail, Calendar, Contacts, Reminders, Notes, Messages, and Safari on the host Mac, for every golem. It asks before each tool.',
      serverName: appleAppsServerName,
      hostOnly: true,
      server: apple,
      unavailable:
        apple === null
          ? 'This server does not run on a Mac, so there are no Apple apps to connect.'
          : null,
    },
    {
      id: 'office365',
      name: 'Microsoft 365',
      summary:
        'Outlook mail, calendar, contacts, and OneDrive on your Microsoft 365 account, for every golem. It asks before each tool.',
      serverName: office365ServerName,
      hostOnly: false,
      server: office365Server,
      unavailable: null,
    },
  ];
}

export function findConnector(
  definitions: readonly ConnectorDefinition[],
  id: string,
): ConnectorDefinition | null {
  return definitions.find((entry) => entry.id === id) ?? null;
}

export function connectorList(
  definitions: readonly ConnectorDefinition[],
  state: {
    enabledNames: ReadonlySet<string>;
    hostDevice: boolean;
    signIn: Office365SignIn | null;
  },
): ConnectorList {
  const signIn = (): Office365SignIn | null => {
    if (state.signIn === null) {
      return null;
    }
    if (state.hostDevice) {
      return state.signIn;
    }
    return { ...state.signIn, verificationUrl: null, userCode: null };
  };
  return {
    hostDevice: state.hostDevice,
    connectors: definitions.map((definition): ConnectorView => ({
      id: definition.id,
      name: definition.name,
      summary: definition.summary,
      serverName: definition.serverName,
      enabled: definition.server !== null && state.enabledNames.has(definition.serverName),
      available: definition.server !== null,
      unavailable: definition.unavailable,
      hostOnly: definition.hostOnly,
      signIn: definition.id === 'office365' && definition.server !== null ? signIn() : null,
    })),
  };
}
