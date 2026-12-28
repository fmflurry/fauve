import { translate } from '@/core/i18n';
export const gatewayPhases = [
  'remote',
  'starting',
  'running',
  'restarting',
  'stopped',
  'unavailable',
  'external',
  'paused',
] as const;

export type GatewayPhase = (typeof gatewayPhases)[number];

export function isGatewayPhase(value: string): value is GatewayPhase {
  return gatewayPhases.some((phase) => phase === value);
}

export function gatewayStatusLabel(phase: GatewayPhase): string {
  switch (phase) {
    case 'running':
      return translate('Gateway running');
    case 'starting':
      return translate('Gateway starting');
    case 'restarting':
      return translate('Gateway restarting');
    case 'stopped':
      return translate('Gateway stopped');
    case 'unavailable':
      return translate('Gateway unavailable');
    case 'remote':
      return translate('Remote gateway');
    case 'external':
      return translate('Gateway external');
    case 'paused':
      return translate('Gateway stopped by you');
  }
}
