import { translate } from '@/core/i18n';
import type { AgentSummary, AgentVersion } from '@fauve/shared';

export type AgentInstallMethod = NonNullable<AgentSummary['installMethod']>;

export type AgentRowState = 'missing' | 'checking' | 'unknown' | 'current' | 'outdated';

export type AgentRow = {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly installable: boolean;
  readonly method: AgentInstallMethod | null;
  readonly state: AgentRowState;
  readonly version: string | null;
  readonly latest: string | null;
};

export function agentRows(
  agents: readonly AgentSummary[],
  versions: readonly AgentVersion[] | null,
): AgentRow[] {
  const rows = agents
    .filter((agent): agent is AgentSummary & { installHint: string } => agent.installHint !== null)
    .map((agent): AgentRow => {
      const found = versions?.find((entry) => entry.id === agent.id);
      const version = found?.version ?? null;
      const latest = found?.latest ?? null;
      return {
        id: agent.id,
        label: agent.label,
        hint: agent.installHint,
        installable: agent.installable !== false,
        method: agent.installMethod ?? null,
        state: rowState(agent.installed, versions !== null, version, latest),
        version,
        latest,
      };
    });
  return [
    ...rows.filter((row) => row.state !== 'missing'),
    ...rows.filter((row) => row.state === 'missing'),
  ];
}

function rowState(
  installed: boolean,
  read: boolean,
  version: string | null,
  latest: string | null,
): AgentRowState {
  if (!installed) {
    return 'missing';
  }
  if (!read) {
    return 'checking';
  }
  if (version === null || latest === null) {
    return 'unknown';
  }
  return compareSemver(version, latest) >= 0 ? 'current' : 'outdated';
}

export function installProgress(
  label: string,
  method: AgentInstallMethod | null,
  action: 'install' | 'update',
): string {
  const verb = action === 'update' ? translate('Updating') : translate('Installing');
  if (method === 'uv-tool') {
    return translate(
      '{0} {1} on the host with uv (uv itself first, if the host has none). This can take a few minutes.',
      verb,
      label,
    );
  }
  if (method === 'npm') {
    return translate('{0} {1} on the host with npm…', verb, label);
  }
  return translate('{0} {1} on the host…', verb, label);
}

export function compareSemver(a: string, b: string): number {
  const [coreA = '', preA] = splitVersion(a);
  const [coreB = '', preB] = splitVersion(b);
  const core = compareParts(coreA.split('.'), coreB.split('.'));
  if (core !== 0) {
    return core;
  }
  if (preA === undefined || preB === undefined) {
    return preA === preB ? 0 : preA === undefined ? 1 : -1;
  }
  return compareParts(preA.split('.'), preB.split('.'));
}

function splitVersion(version: string): [string, string | undefined] {
  const [withoutBuild = ''] = version.split('+');
  const dash = withoutBuild.indexOf('-');
  return dash === -1
    ? [withoutBuild, undefined]
    : [withoutBuild.slice(0, dash), withoutBuild.slice(dash + 1)];
}

function compareParts(a: readonly string[], b: readonly string[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index];
    const right = b[index];
    if (left === undefined || right === undefined) {
      return left === right ? 0 : left === undefined ? -1 : 1;
    }
    const numeric = /^\d+$/.test(left) && /^\d+$/.test(right);
    const order = numeric ? Number(left) - Number(right) : left < right ? -1 : left > right ? 1 : 0;
    if (order !== 0) {
      return Math.sign(order);
    }
  }
  return 0;
}
