import { describe, expect, it, vi } from 'vitest';
import { loudness, playAloud } from '@/modules/bots/infrastructure/adapters/voice-meter';

function clip(): AudioBufferSourceNode & EventTarget {
  return Object.assign(new EventTarget(), {
    connect: vi.fn(),
  }) as unknown as AudioBufferSourceNode & EventTarget;
}

describe('the voice meter', () => {
  it('measures the clip that plays, and nothing once it has ended', () => {
    const analyser = {
      fftSize: 0,
      smoothingTimeConstant: 0,
      getFloatTimeDomainData: (into: Float32Array) => into.fill(0.1),
    };
    const context = {
      destination: {},
      createAnalyser: () => analyser,
    } as unknown as AudioContext;
    expect(loudness()).toBeNull();
    const source = clip();
    playAloud(source, context);
    expect(source.connect).toHaveBeenCalledWith(context.destination);
    expect(loudness()).toBeCloseTo(0.5);
    source.dispatchEvent(new Event('ended'));
    expect(loudness()).toBeNull();
  });

  it('still plays where sound cannot be measured', () => {
    const context = { destination: {} } as unknown as AudioContext;
    const source = clip();
    playAloud(source, context);
    expect(source.connect).toHaveBeenCalledOnce();
    expect(loudness()).toBeNull();
  });
});
