type Meter = {
  readonly analyser: AnalyserNode;
  readonly samples: Float32Array<ArrayBuffer>;
  readonly playing: Set<AudioBufferSourceNode>;
};

const meters = new WeakMap<AudioContext, Meter | null>();
let latest: Meter | null = null;

/** Plays a clip, and lets the golem on screen move its mouth to it. */
export function playAloud(source: AudioBufferSourceNode, context: AudioContext): void {
  source.connect(context.destination);
  let meter = meters.get(context);
  if (meter === undefined) {
    meter = open(context);
    meters.set(context, meter);
  }
  if (meter === null) return;
  const { analyser, playing } = meter;
  source.connect(analyser);
  playing.add(source);
  source.addEventListener('ended', () => playing.delete(source), { once: true });
  latest = meter;
}

/** 0 to 1, or null when no clip plays here to be measured. */
export function loudness(): number | null {
  if (latest === null || latest.playing.size === 0) return null;
  const { analyser, samples } = latest;
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / samples.length) * 5);
}

function open(context: AudioContext): Meter | null {
  if (typeof context.createAnalyser !== 'function') return null;
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.4;
  return { analyser, samples: new Float32Array(analyser.fftSize), playing: new Set() };
}
