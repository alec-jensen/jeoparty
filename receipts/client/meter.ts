// How loud things are right now, for the set to react to. The sound code fills it in and the 3D code
// reads it, so neither has to load the other.
interface Point { x: number; y: number; z: number }

export const meter = {
  /** What a firework sounds like, once there is any sound: leaving the ground, and going off. */
  firework: null as { up: () => void; burst: () => void } | null,
  /** 0 to 1. */
  bass: 0,
  mid: 0,
  high: 0,
  /** Refreshes the levels; set once there is any sound to measure. */
  read: null as (() => void) | null,
  /** Tells the sound where it is being heard from, once there is a set to hear it on. */
  listen: null as ((at: Point, facing: Point) => void) | null,
};

/** Follows an analyser: quick to rise, slower to fall, and led by the beat rather than the volume. */
export function follow(analyser: AnalyserNode) {
  const bins = new Uint8Array(analyser.frequencyBinCount);
  const hz = analyser.context.sampleRate / analyser.fftSize;
  const bands = [['bass', 30, 140], ['mid', 300, 2000], ['high', 4000, 11000]] as const;
  /** The usual level lately, and how far above it the beats reach. */
  const usual = { bass: 0, mid: 0, high: 0 };
  const reach = { bass: 0.1, mid: 0.1, high: 0.1 };
  meter.read = () => {
    analyser.getByteFrequencyData(bins);
    for (const [name, from, to] of bands) {
      const start = Math.max(1, Math.floor(from / hz));
      const end = Math.max(start + 1, Math.ceil(to / hz));
      let sum = 0;
      for (let i = start; i < end; i++) sum += bins[i]!;
      const level = sum / (end - start) / 255;
      // React to what stands out from the last second or so: loud music never drops far, so its
      // level alone would hold everything open.
      usual[name] += (level - usual[name]) * 0.03;
      const above = Math.max(0, level - usual[name]);
      reach[name] = Math.max(0.035, above, reach[name] * 0.994);
      const now = level < 0.04 ? 0 : Math.min(1, (above / reach[name]) * 0.85 + level * 0.15);
      meter[name] += (now - meter[name]) * (now > meter[name] ? 0.65 : 0.16);
    }
  };
}
