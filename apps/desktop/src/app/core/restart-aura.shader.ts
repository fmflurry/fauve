/** How far the front strays from a perfect arc, in CSS pixels. */
export const auraStray = 100;

export const auraVertex = `
attribute vec2 aCorner;
void main() {
  gl_Position = vec4(aCorner, 0.0, 1.0);
}`;

/** One pass over the window. Colours leave premultiplied, so the light adds to the app under it. */
export const auraFragment = `
precision highp float;
uniform vec2 uSize;
uniform vec2 uFrom;
uniform float uRatio;
uniform float uRadius;
uniform float uTime;
uniform vec3 uGlow;
uniform vec3 uStone;

vec2 scatter(vec2 cell) {
  vec3 p = fract(vec3(cell.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.xx + p.yz) * p.zy);
}

float noise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(scatter(cell).x, scatter(cell + vec2(1.0, 0.0)).x, f.x),
    mix(scatter(cell + vec2(0.0, 1.0)).x, scatter(cell + vec2(1.0, 1.0)).x, f.x),
    f.y
  );
}

float smoke(vec2 p) {
  return noise(p) * 0.55 + noise(p * 2.1 + 7.3) * 0.3 + noise(p * 4.3 + 2.9) * 0.15;
}

/** x: distance to the nearest joint between two stones. y: a shade of its own for each stone. */
vec2 masonry(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 near = vec2(0.0);
  vec2 toNear = vec2(0.0);
  float best = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 step = vec2(float(x), float(y));
      vec2 to = step + 0.12 + 0.76 * scatter(cell + step) - f;
      float d = dot(to, to);
      if (d < best) {
        best = d;
        toNear = to;
        near = step;
      }
    }
  }
  float edge = 8.0;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 step = near + vec2(float(x), float(y));
      vec2 to = step + 0.12 + 0.76 * scatter(cell + step) - f;
      vec2 gap = to - toNear;
      if (dot(gap, gap) > 0.0001) {
        edge = min(edge, dot(0.5 * (toNear + to), normalize(gap)));
      }
    }
  }
  return vec2(edge, scatter(cell + near + 19.7).y);
}

float embers(vec2 p, vec2 heading, float size, float speed) {
  vec2 q = (p - heading * uTime * speed) / size;
  vec2 cell = floor(q);
  vec2 seed = scatter(cell + size);
  vec2 at = 0.25 + 0.5 * scatter(cell + 4.1);
  float d = length(fract(q) - at) * size;
  float twinkle = 0.55 + 0.45 * sin(uTime * 9.0 + seed.x * 40.0);
  return step(0.45, seed.y) * twinkle * (exp(-d * d / 3.0) + 0.3 * exp(-d / 5.0));
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y * uRatio - gl_FragCoord.y) / uRatio;
  vec2 away = p - uFrom;
  float far = length(away);
  vec2 heading = away / max(far, 1.0);

  float loose = smoothstep(20.0, 420.0, uRadius);
  float opened = smoothstep(16.0, 110.0, uRadius);
  float curl = smoke(p / 190.0 - heading * uTime * 0.55) - 0.5;
  float ahead = far - uRadius + curl * ${(auraStray * 2).toFixed(1)} * loose;
  float past = max(-ahead, 0.0);
  float before = max(ahead, 0.0);

  // The first spark is a full disc. It opens into an arc as it leaves the button.
  float crest = exp(-before * before / 500.0) * mix(1.0, exp(-past * past / 2400.0), opened);
  float body = exp(-past / mix(60.0, 130.0, loose)) * exp(-before / 60.0);
  float haze = exp(-past / 260.0) * exp(-before / 170.0);

  vec2 wall = masonry(p / 112.0);
  float joint = exp(-wall.x * 26.0);
  float vein = exp(-wall.x * 90.0);
  float cover = smoothstep(0.0, 230.0, past + (wall.y - 0.5) * 70.0 * step(1.0, past));

  float wake = exp(-past / 300.0) * exp(-before / 40.0);
  float breath = 0.12 + 0.05 * sin(uTime * 2.6 + wall.y * 6.0);
  float seams = (vein * 1.1 + joint * 0.45) * max(wake, breath * cover);

  float sparks = embers(p, heading, 74.0, 210.0) + embers(p + 31.0, heading, 47.0, 150.0);
  sparks *= exp(-past / 130.0) * exp(-before / 90.0) * smoothstep(60.0, 260.0, uRadius);

  vec3 hot = mix(uGlow, vec3(1.0, 0.97, 0.9), 0.72);
  vec3 light = uGlow * (haze * 0.36 + body * 0.5) + mix(uGlow, hot, 0.7 * crest) * crest * 0.42;
  light += mix(uGlow, hot, 0.45 * wake) * seams * 0.9 + mix(uGlow, hot, 0.6) * sparks;

  vec3 stone = uStone * (0.72 + 0.5 * wall.y) * (1.0 - 0.45 * joint);
  float veil = cover * 0.96;
  vec3 color = stone * veil + light * (1.0 - 0.12 * veil);
  // A wide glow over a dark app shows its steps without a grain.
  color += (scatter(gl_FragCoord.xy + fract(uTime) * 61.0).x - 0.5) / 160.0 * min(1.0, 40.0 * haze);
  color = max(color, 0.0);
  float alpha = clamp(max(veil, max(color.r, max(color.g, color.b))), 0.0, 1.0);
  gl_FragColor = vec4(min(color, vec3(alpha)), alpha);
}`;
