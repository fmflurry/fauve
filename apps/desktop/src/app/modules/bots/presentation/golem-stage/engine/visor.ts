import type { GazeKind } from '@fauve/shared';
import { Color, MeshPhysicalMaterial, Vector2, Vector4, type IUniform } from 'three';

/**
 * One eye as a stroke: a quadratic curve from `a` to `b`, pulled by `bend`, `thick` wide.
 * Every expression is a set of these numbers, so any two of them blend.
 */
export type Stroke = {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly cx: number;
  readonly cy: number;
  readonly thick: number;
};

export type Expression = {
  readonly left: Stroke;
  readonly right: Stroke;
  readonly blush: number;
};

const pill = (wide: number, tall: number, y = 0): Stroke => ({
  ax: 0,
  ay: y - tall,
  bx: 0,
  by: y + tall,
  cx: 0,
  cy: y,
  thick: wide,
});

const arch = (half: number, rise: number, thick: number, y = 0): Stroke => ({
  ax: -half,
  ay: y - rise * 0.4,
  bx: half,
  by: y - rise * 0.4,
  cx: 0,
  cy: y + rise * 1.6,
  thick,
});

const both = (stroke: Stroke, blush = 0): Expression => ({
  left: stroke,
  right: {
    ...stroke,
    ax: -stroke.bx,
    bx: -stroke.ax,
    cx: -stroke.cx,
    ay: stroke.by,
    by: stroke.ay,
  },
  blush,
});

const opened: Record<GazeKind, Stroke> = {
  round: pill(0.112, 0.036),
  bright: pill(0.092, 0.1),
  gentle: { ax: -0.105, ay: -0.03, bx: 0.105, by: -0.03, cx: 0, cy: 0.12, thick: 0.058 },
  keen: { ax: -0.1, ay: 0.045, bx: 0.1, by: -0.02, cx: 0, cy: 0.012, thick: 0.062 },
};

export const expressions = {
  open: (gaze: GazeKind): Expression => both(opened[gaze]),
  wide: (gaze: GazeKind): Expression => {
    const eye = opened[gaze];
    return both({ ...eye, thick: eye.thick * 1.16 + 0.006, ay: eye.ay * 1.1, by: eye.by * 1.1 });
  },
  happy: (): Expression => both(arch(0.135, 0.11, 0.036), 1),
  pensive: (): Expression => ({
    left: pill(0.082, 0.038),
    right: pill(0.096, 0.054, 0.046),
    blush: 0.55,
  }),
  focused: (): Expression =>
    both({ ax: -0.115, ay: 0.03, bx: 0.115, by: 0.0, cx: 0, cy: 0.018, thick: 0.036 }),
  wondering: (gaze: GazeKind): Expression => {
    const { left, right } = both(opened[gaze]);
    return {
      left: { ...left, thick: left.thick * 0.8 },
      right: {
        ...right,
        thick: right.thick * 1.1,
        ay: right.ay + 0.03,
        by: right.by + 0.03,
        cy: right.cy + 0.03,
      },
      blush: 0,
    };
  },
  asleep: (): Expression => both(arch(0.11, -0.055, 0.024, -0.03)),
} as const;

export function blend(from: Stroke, to: Stroke, share: number): Stroke {
  const mix = (a: number, b: number): number => a + (b - a) * share;
  return {
    ax: mix(from.ax, to.ax),
    ay: mix(from.ay, to.ay),
    bx: mix(from.bx, to.bx),
    by: mix(from.by, to.by),
    cx: mix(from.cx, to.cx),
    cy: mix(from.cy, to.cy),
    thick: mix(from.thick, to.thick),
  };
}

export type VisorUniforms = {
  uGlow: IUniform<Color>;
  uLit: IUniform<number>;
  uFace: IUniform<Vector4>;
  uGaze: IUniform<Vector2>;
  uLeftA: IUniform<Vector4>;
  uLeftB: IUniform<Vector4>;
  uRightA: IUniform<Vector4>;
  uRightB: IUniform<Vector4>;
  uBlink: IUniform<number>;
  uBlush: IUniform<number>;
  /** How open the mouth is: 0 hides it. */
  uMouth: IUniform<number>;
  uVoice: IUniform<number>;
  uTime: IUniform<number>;
};

export function visorUniforms(glow: Color, face: Vector4, time: IUniform<number>): VisorUniforms {
  return {
    uGlow: { value: glow },
    uLit: { value: 1 },
    uFace: { value: face },
    uGaze: { value: new Vector2() },
    uLeftA: { value: new Vector4() },
    uLeftB: { value: new Vector4() },
    uRightA: { value: new Vector4() },
    uRightB: { value: new Vector4() },
    uBlink: { value: 0 },
    uBlush: { value: 0 },
    uMouth: { value: 0 },
    uVoice: { value: 0 },
    uTime: time,
  };
}

export function writeStroke(a: Vector4, b: Vector4, stroke: Stroke): void {
  a.set(stroke.ax, stroke.ay, stroke.bx, stroke.by);
  b.set(stroke.cx, stroke.cy, stroke.thick, 0);
}

const face = /* glsl */ `
  uniform vec3 uGlow;
  uniform float uLit;
  uniform vec4 uFace;
  uniform vec2 uGaze;
  uniform vec4 uLeftA;
  uniform vec4 uLeftB;
  uniform vec4 uRightA;
  uniform vec4 uRightB;
  uniform float uBlink;
  uniform float uBlush;
  uniform float uMouth;
  uniform float uVoice;
  uniform float uTime;
  varying vec3 vRest;

  float toSegment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0));
  }

  float stroke(vec2 p, vec4 ends, vec4 bend) {
    vec2 a = ends.xy;
    vec2 b = ends.zw;
    vec2 c = bend.xy;
    float open = 1.0 - uBlink;
    a.y *= open;
    b.y *= open;
    c.y *= open;
    float nearest = 10.0;
    vec2 last = a;
    for (int i = 1; i <= 8; i++) {
      float t = float(i) / 8.0;
      vec2 next = mix(mix(a, c, t), mix(c, b, t), t);
      nearest = min(nearest, toSegment(p, last, next));
      last = next;
    }
    float squash = mix(1.0, 0.24, uBlink);
    return nearest - bend.z * squash;
  }

  vec2 lamp(float d, float soft) {
    float core = 1.0 - smoothstep(-0.012, 0.012, d);
    float halo = exp(-max(d, 0.0) * soft);
    return vec2(core, halo * halo * 0.4 + halo * 0.3);
  }
`;

const shine = /* glsl */ `
  #include <emissivemap_fragment>
  vec2 p = vec2(vRest.x, vRest.y - uFace.y);
  float front = smoothstep(0.0, 0.2, vRest.z);
  vec2 look = uGaze;
  float spread = uFace.x;
  float dl = stroke(p - vec2(-spread, 0.0) - look, uLeftA, uLeftB);
  float dr = stroke(p - vec2(spread, 0.0) - look, uRightA, uRightB);
  vec2 eyes = max(lamp(dl, 11.0), lamp(dr, 11.0));
  float cheek = 10.0;
  for (int side = -1; side <= 1; side += 2) {
    float s = float(side);
    vec2 at = p - vec2(s * (spread + 0.11), -0.17) - look * 0.8;
    cheek = min(cheek, toSegment(at, vec2(-0.045, -0.018), vec2(-0.027, 0.018)) - 0.013);
    cheek = min(cheek, toSegment(at, vec2(0.018, -0.018), vec2(0.036, 0.018)) - 0.013);
  }
  vec2 cheeks = lamp(cheek, 22.0) * uBlush;
  float mx = p.x - look.x * 0.6;
  float reach = 0.115 * uMouth;
  float ripple = sin(mx * 46.0 + uTime * 15.0) * 0.5 + sin(mx * 27.0 - uTime * 11.0) * 0.5;
  float swell = uVoice * 0.075 * exp(-mx * mx * 90.0);
  float my = p.y + 0.225 - look.y * 0.6 - ripple * uVoice * 0.02 + 0.02 - mx * mx * 0.9;
  vec2 inMouth = vec2(max(abs(mx) - reach, 0.0), max(abs(my) - swell, 0.0));
  float dm = length(inMouth) - 0.014;
  vec2 mouth = lamp(dm, 18.0) * smoothstep(0.02, 0.3, uMouth);
  vec3 hot = mix(pow(uGlow, vec3(0.45)), vec3(1.0), 0.16);
  float power = uLit * front;
  totalEmissiveRadiance += hot * (eyes.x * 0.98 + mouth.x * 0.9) * power;
  totalEmissiveRadiance += uGlow * (eyes.y * (1.0 - eyes.x) * 0.95 + mouth.y * 0.5 + cheeks.x * 1.5 + cheeks.y * 0.35) * power;
`;

export function visorMaterial(uniforms: VisorUniforms): MeshPhysicalMaterial {
  const material = new MeshPhysicalMaterial({
    color: '#050507',
    roughness: 0.34,
    metalness: 0,
    clearcoat: 0.7,
    clearcoatRoughness: 0.16,
    envMapIntensity: 0.5,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${face}`)
      .replace('#include <emissivemap_fragment>', shine)
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\nreflectedLight.directSpecular *= 0.0;\nclearcoatSpecularDirect *= 0.0;',
      );
  };
  return material;
}
