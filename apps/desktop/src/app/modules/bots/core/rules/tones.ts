/** How far the owner may go when they mix a color, so that it still reads as stone, moss or light. */
export type ToneRange = {
  readonly saturation: number;
  readonly from: number;
  readonly to: number;
};

/** `hue` in degrees, `shade` from 0 to 100 within the range. */
export type Tone = { readonly hue: number; readonly shade: number };

export function toneOf(color: string, { from, to }: ToneRange): Tone {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map(
    (at) => Number.parseInt(color.slice(at, at + 2), 16) / 255,
  );
  const most = Math.max(red, green, blue);
  const spread = most - Math.min(red, green, blue);
  const light = most - spread / 2;
  const turn =
    spread === 0
      ? 0
      : most === red
        ? (green - blue) / spread
        : most === green
          ? (blue - red) / spread + 2
          : (red - green) / spread + 4;
  const shade = ((light - from) / (to - from)) * 100;
  return {
    hue: Math.round((turn * 60 + 360) % 360),
    shade: Math.round(Math.min(100, Math.max(0, shade))),
  };
}

export function toneColor({ hue, shade }: Tone, { saturation, from, to }: ToneRange): string {
  const light = from + ((to - from) * shade) / 100;
  const reach = saturation * Math.min(light, 1 - light);
  const channel = (offset: number): string => {
    const at = (offset + hue / 30) % 12;
    const value = light - reach * Math.max(-1, Math.min(at - 3, 9 - at, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}
