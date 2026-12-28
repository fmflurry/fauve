import { describe, expect, it } from 'vitest';
import { gatewayStatusLabel, isGatewayPhase } from './gateway-status.rule';

describe('gateway status label', () => {
  it('names each supervisor phase', () => {
    expect(gatewayStatusLabel('running')).toBe('Gateway running');
    expect(gatewayStatusLabel('starting')).toBe('Gateway starting');
    expect(gatewayStatusLabel('restarting')).toBe('Gateway restarting');
    expect(gatewayStatusLabel('stopped')).toBe('Gateway stopped');
    expect(gatewayStatusLabel('unavailable')).toBe('Gateway unavailable');
    expect(gatewayStatusLabel('remote')).toBe('Remote gateway');
    expect(gatewayStatusLabel('external')).toBe('Gateway external');
    expect(gatewayStatusLabel('paused')).toBe('Gateway stopped by you');
    expect(isGatewayPhase('running')).toBe(true);
    expect(isGatewayPhase('host')).toBe(false);
  });
});
