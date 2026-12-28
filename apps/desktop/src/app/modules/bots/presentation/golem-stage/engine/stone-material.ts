import {
  Color,
  MeshDepthMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
  Vector3,
  type IUniform,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { Shell } from './anatomy';
import type { StoneRecipe } from './palette';
import { bevel, shareless } from './stones';

export type StoneUniforms = {
  /** 0 is a heap of stones on the ground, 1 a golem. */
  uBuild: IUniform<number>;
  uTime: IUniform<number>;
  uGlow: IUniform<Color>;
  /** Light that leaks from the seams. */
  uSeam: IUniform<number>;
  /** Light of the carved mark. */
  uMark: IUniform<number>;
};

/** `stone` is the center of a stone and its variation. */
const motion = /* glsl */ `
  uniform float uBuild;
  uniform float uTime;

  mat3 turnAround(vec3 axis, float angle) {
    float s = sin(angle);
    float c = cos(angle);
    float k = 1.0 - c;
    return mat3(
      c + axis.x * axis.x * k, axis.y * axis.x * k + axis.z * s, axis.z * axis.x * k - axis.y * s,
      axis.x * axis.y * k - axis.z * s, c + axis.y * axis.y * k, axis.z * axis.y * k + axis.x * s,
      axis.x * axis.z * k + axis.y * s, axis.y * axis.z * k - axis.x * s, c + axis.z * axis.z * k
    );
  }

  float away(vec4 stone) {
    float delay = stone.w * 0.34 + clamp(stone.y + 1.0, 0.0, 2.4) * 0.13;
    float t = clamp((uBuild - delay) / 0.34, 0.0, 1.0);
    return pow(1.0 - t, 3.0);
  }

  mat3 tumble(vec4 stone, float far) {
    float turn = stone.w * 61.0;
    vec3 axis = normalize(vec3(sin(turn), cos(turn * 1.7), sin(turn * 2.3) + 0.2));
    return turnAround(axis, far * (3.0 + stone.w * 5.0) + far * uTime * 0.25);
  }
`;

const flight = /* glsl */ `
  attribute vec4 aStone;
  attribute float aRow;
  varying vec3 vRest;
  varying float vRow;
  varying float vKind;
  ${motion}

  vec3 drift(float far) {
    float turn = aStone.w * 41.0 + far * 2.4 + uTime * 0.12 * far;
    float reach = far * (1.5 + aStone.w * 1.9);
    float lift = sin(far * 3.14159) * 0.9 + far * sin(uTime * 0.9 + aStone.w * 20.0) * 0.12;
    return vec3(cos(turn) * reach, lift - far * (aStone.y * 0.55 + 0.15), sin(turn) * reach * 0.8);
  }
`;

const grain = /* glsl */ `
  ${motion}
  uniform vec3 uGlow;
  uniform vec3 uMoss;
  uniform vec3 uRim;
  uniform float uSeam;
  uniform float uMark;
  uniform float uMossLine;
  uniform float uSpeckle;
  uniform float uStrata;
  uniform float uVein;
  uniform float uPores;
  uniform float uRelief;
  uniform float uPolish;
  uniform highp sampler2D uFacets;
  uniform sampler2D uSigil;
  uniform vec4 uBelly;
  uniform highp mat3 normalMatrix;
  uniform vec4 uShell;
  uniform float uTaper;
  varying vec3 vRest;
  varying float vRow;
  varying float vKind;

  // 0 on the skin of the body, 1 deep in a seam.
  float inside(vec3 at) {
    float reach = length(at);
    vec3 way = at / reach;
    float pull = 1.0 - uTaper * pow(max(way.y, 0.0), 1.4);
    vec3 share = pow(abs(way) / (uShell.xyz * vec3(pull, 1.0, pull)) + 1e-4, vec3(uShell.w));
    return clamp((pow(share.x + share.y + share.z, -1.0 / uShell.w) - reach - 0.02) / 0.26, 0.0, 1.0);
  }

  float hash31(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  // Value and gradient of 3D noise.
  vec4 noised(vec3 x) {
    vec3 p = floor(x);
    vec3 w = fract(x);
    vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
    vec3 du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
    float a = hash31(p);
    float b = hash31(p + vec3(1.0, 0.0, 0.0));
    float c = hash31(p + vec3(0.0, 1.0, 0.0));
    float d = hash31(p + vec3(1.0, 1.0, 0.0));
    float e = hash31(p + vec3(0.0, 0.0, 1.0));
    float f = hash31(p + vec3(1.0, 0.0, 1.0));
    float g = hash31(p + vec3(0.0, 1.0, 1.0));
    float h = hash31(p + vec3(1.0, 1.0, 1.0));
    float k0 = a;
    float k1 = b - a;
    float k2 = c - a;
    float k3 = e - a;
    float k4 = a - b - c + d;
    float k5 = a - c - e + g;
    float k6 = a - b - e + f;
    float k7 = -a + b + c - d + e - f - g + h;
    return vec4(
      k0 + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z,
      du * vec3(
        k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
        k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
        k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y
      )
    );
  }

  // Each octave turns, so the lattice of the noise never shows.
  const mat3 twist = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);

  vec4 fbm(vec3 x, float roughen) {
    vec4 sum = vec4(0.0);
    float gain = 0.5;
    mat3 basis = twist;
    for (int octave = 0; octave < STONE_OCTAVES; octave++) {
      vec4 n = noised(basis * x + float(octave) * 7.3);
      sum += gain * vec4(n.x, n.yzw * basis);
      gain *= roughen;
      basis = 2.03 * twist * basis;
    }
    return sum;
  }

  vec4 turned(vec3 x, float scale) {
    vec4 n = noised(twist * x * scale);
    return vec4(n.x, n.yzw * twist);
  }
`;

const paint = /* glsl */ `
  #include <color_fragment>
  vec3 rest = vRest + vKind * 13.0;
  float seam = uShell.w > 0.0 ? inside(vRest) : 0.0;
  int row = int(vRow + 0.5);
  vec4 seat = texelFetch(uFacets, ivec2(0, row), 0);
  vec3 reach = vRest - seat.xyz;
  vec4 face = vec4(0.0, 0.0, 1.0, 0.0);
  vec3 slope = reach * 1e-6;
  float nearest = 0.0;
  float next = 0.0;
  for (int index = 1; index <= int(seat.w); index++) {
    vec4 facet = texelFetch(uFacets, ivec2(index, row), 0);
    float along = dot(reach, facet.xyz);
    if (along < STONE_SHARELESS) continue;
    float weight = pow(along, STONE_BEVEL);
    slope += facet.xyz * weight / along;
    if (weight > nearest) {
      next = nearest;
      nearest = weight;
      face = facet;
    } else {
      next = max(next, weight);
    }
  }
  vec3 restN = normalize(slope);
  float corner = nearest > 0.0 ? next / nearest : 0.0;
  vec4 broad = fbm(rest * 2.1, 0.5);
  vec4 fine = fbm(rest * 11.0, 0.62);
  float grainFade = 1.0 - smoothstep(0.2, 0.9, length(fwidth(rest)) * 70.0);
  vec4 dust = turned(rest, 58.0);
  vec4 grit = turned(rest.zxy + 3.7, 104.0);
  vec3 bump = broad.yzw * 0.05 + fine.yzw * 0.022 + (dust.yzw + grit.zwy * 0.7) * 0.0035 * grainFade;
  vec3 stone = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))), diffuseColor.rgb, 0.8);
  stone *= 0.86 + 0.28 * fract(vKind * 7.7);
  stone = mix(stone, stone * vec3(1.06, 0.98, 0.9), fract(vKind * 3.1));
  stone *= mix((0.72 + 0.56 * broad.x) * (0.84 + 0.34 * fine.x), 1.0, uPolish * uPolish);

  float bands = sin((vRest.y * 26.0 + broad.x * 5.0) + vKind * 4.0);
  stone *= 1.0 + uStrata * 0.16 * bands;
  bump.y += uStrata * 0.18 * cos((vRest.y * 26.0 + broad.x * 5.0) + vKind * 4.0);

  float mixed = dust.x * 0.55 + grit.x * 0.45;
  float flecks = smoothstep(0.62, 0.78, mixed) - smoothstep(0.38, 0.24, mixed);
  stone *= 1.0 + uSpeckle * 0.34 * flecks * grainFade;

  float line = abs(broad.x + 0.35 * fine.x - 0.68);
  float vein = 1.0 - smoothstep(0.0, 0.035, line);
  stone = mix(stone, mix(stone * 0.45, uGlow, 0.18), uVein * (vein * 0.75 + 0.18 * (1.0 - smoothstep(0.0, 0.16, line))));

  vec4 pits = turned(rest, 17.0);
  float pit = smoothstep(0.24, 0.1, pits.x) * uPores;
  stone *= 1.0 - 0.6 * pit;
  bump -= pits.yzw * 0.05 * smoothstep(0.34, 0.12, pits.x) * uPores;

  float edge = smoothstep(0.45, 1.0, corner + (fine.x - 0.5) * 0.5 * (1.0 - uPolish));
  float chipped = edge * (1.0 - seam) * smoothstep(0.32, 0.62, fine.x + broad.x * 0.3);
  stone = mix(stone, stone * 1.5 + 0.035, chipped * 0.55 * (1.0 - uPolish));
  stone *= mix(1.0, 0.22, smoothstep(0.0, 0.9, seam));

  float settle = smoothstep(uMossLine - 0.3, uMossLine + 0.16, vRest.y + (broad.x - 0.5) * 0.7 - abs(vRest.x + 0.25) * 0.22);
  float mossy = settle * smoothstep(0.25, 0.62, restN.y + (fine.x - 0.5) * 1.1 + seam * 0.5);
  mossy = max(mossy, 0.85 * smoothstep(0.35, 0.8, seam) * smoothstep(0.62, 0.78, broad.x) * smoothstep(-0.2, 0.5, restN.y));
  mossy *= smoothstep(0.86, 1.0, uBuild);
  vec4 fuzz = turned(rest, 38.0);
  stone = mix(stone, uMoss * (0.34 + 0.9 * fuzz.x) * (0.75 + 0.5 * broad.x), mossy);
  bump *= uRelief;
  #ifdef STONE_GLASS
    // Glass breaks in shells: rings that spread over each face from the blow that made it.
    vec3 flatN = normalize(face.xyz);
    vec3 along = normalize(cross(flatN, vec3(0.31, 0.92, 0.24)));
    float blow = face.w * 6.2831853;
    vec3 ripple = reach - flatN * dot(reach, flatN)
      - (along * cos(blow) + cross(flatN, along) * sin(blow)) * (0.22 + 0.2 * fract(face.w * 7.0));
    float spread = length(ripple);
    float ring = cos(spread * 46.0 + broad.x * 4.0) * exp(-spread * 5.5);
    bump += ripple / max(spread, 1e-3) * ring * 0.05 * (1.0 - smoothstep(0.05, 0.5, corner));
  #endif
  bump = mix(bump, fuzz.yzw * 0.03, mossy);

  vec2 markUv = (vRest.xy - uBelly.xy) / uBelly.w;
  float tilt = 0.12;
  markUv = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * markUv;
  markUv = markUv * 0.5 + 0.5;
  float onBelly = step(0.0, vRest.z) * smoothstep(0.1, 0.35, restN.z)
    * step(0.0, markUv.x) * step(markUv.x, 1.0) * step(0.0, markUv.y) * step(markUv.y, 1.0);
  vec4 mark = texture2D(uSigil, markUv) * onBelly;
  float markStep = 1.0 / 128.0;
  vec2 markSlope = vec2(
    texture2D(uSigil, markUv + vec2(markStep, 0.0)).r - texture2D(uSigil, markUv - vec2(markStep, 0.0)).r,
    texture2D(uSigil, markUv + vec2(0.0, markStep)).r - texture2D(uSigil, markUv - vec2(0.0, markStep)).r
  ) * onBelly;
  bump.xy -= markSlope * 0.5;
  stone *= 1.0 - 0.72 * mark.r;
  diffuseColor.rgb = max(stone, vec3(0.0));
`;

const relief = /* glsl */ `
  #include <normal_fragment_maps>
  vec3 lean = bump - restN * dot(bump, restN);
  vec3 facing = restN - lean;
  if (uBuild < 1.0) {
    vec4 stoneAt = vec4(seat.xyz, vKind);
    facing = tumble(stoneAt, away(stoneAt)) * facing;
  }
  normal = normalize(normalMatrix * facing);
`;

const light = /* glsl */ `
  #include <emissivemap_fragment>
  float wave = 0.72 + 0.28 * sin(uTime * 1.7 - vRest.y * 3.2 + broad.x * 6.0);
  float inner = smoothstep(0.35, 1.0, seam);
  totalEmissiveRadiance += uGlow * inner * inner * uSeam * wave * (1.0 - mossy);
  vec3 hot = mix(pow(uGlow, vec3(0.45)), vec3(1.0), 0.12);
  totalEmissiveRadiance += (hot * mark.r * 0.95 + uGlow * mark.g * (1.0 - mark.r) * 0.8) * uMark;
  float front = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
  totalEmissiveRadiance += uRim * pow(1.0 - front, 3.5) * (0.35 + 0.65 * smoothstep(-0.4, 0.8, normal.y)) * (1.0 - seam);
`;

const shade = /* glsl */ `
  #include <aomap_fragment>
  float open = mix(1.0, 0.12, smoothstep(0.0, 0.8, seam));
  reflectedLight.indirectDiffuse *= open;
  reflectedLight.indirectSpecular *= open * open;
  reflectedLight.directSpecular *= open;
`;

function fly(shader: WebGLProgramParametersWithUniforms, uniforms: StoneUniforms): void {
  shader.uniforms['uBuild'] = uniforms.uBuild;
  shader.uniforms['uTime'] = uniforms.uTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${flight}`)
    .replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
       objectNormal = tumble(aStone, away(aStone)) * objectNormal;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vRest = position;
       vRow = aRow;
       vKind = aStone.w;
       float far = away(aStone);
       transformed = aStone.xyz + tumble(aStone, far) * (position - aStone.xyz) * mix(1.0, 0.82, far) + drift(far);`,
    );
}

export type StoneLook = {
  readonly color: Color;
  readonly moss: Color;
  readonly recipe: StoneRecipe;
  readonly sigil: Texture;
  readonly belly: { readonly center: Vector3; readonly size: number } | null;
  readonly mossLine: number;
  /** Null for stones that stand apart, and have no seams. */
  readonly shell: Shell | null;
  readonly octaves: number;
  readonly facets: Texture;
  /** The room that a polished stone shows. */
  readonly room: Texture;
};

export function stoneMaterial(look: StoneLook, uniforms: StoneUniforms): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: look.color.clone().multiplyScalar(look.recipe.shade),
    roughness: look.recipe.roughness,
    metalness: 0,
  });
  const { belly, shell } = look;
  material.defines = {
    ...material.defines,
    STONE_OCTAVES: look.octaves,
    STONE_BEVEL: bevel.toFixed(1),
    // A triangle runs a little under the surface that it stands for.
    STONE_SHARELESS: (shareless * 0.98).toFixed(3),
  };
  const { polish } = look.recipe;
  if (polish > 0) {
    material.envMap = look.room;
    material.envMapIntensity = 0.4 + 0.9 * polish;
  }
  if (polish === 1) material.defines['STONE_GLASS'] = '';
  material.onBeforeCompile = (shader) => {
    fly(shader, uniforms);
    Object.assign(shader.uniforms, uniforms, {
      uMoss: { value: look.moss },
      uRim: { value: new Color('#6f6a96').multiplyScalar(0.34) },
      uMossLine: { value: look.mossLine },
      uSpeckle: { value: look.recipe.speckle },
      uStrata: { value: look.recipe.strata },
      uVein: { value: look.recipe.vein },
      uPores: { value: look.recipe.pores },
      uRelief: { value: look.recipe.relief },
      uPolish: { value: polish },
      uFacets: { value: look.facets },
      uShell: { value: shell === null ? [1, 1, 1, 0] : [...shell.size.toArray(), shell.power] },
      uTaper: { value: shell?.taper ?? 0 },
      uSigil: { value: look.sigil },
      uBelly: {
        value:
          belly === null
            ? [99, 99, 99, 1]
            : [belly.center.x, belly.center.y, belly.center.z, belly.size],
      },
    });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${grain}`)
      .replace('#include <color_fragment>', paint)
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = clamp(roughnessFactor + ((fine.x - 0.5) * 0.3 - chipped * 0.12) * (1.0 - uPolish), 0.05, 1.0);
         roughnessFactor = mix(roughnessFactor, 1.0, mossy);`,
      )
      .replace('#include <normal_fragment_maps>', relief)
      .replace('#include <emissivemap_fragment>', light)
      .replace('#include <aomap_fragment>', shade);
  };
  return material;
}

export function stoneDepthMaterial(uniforms: StoneUniforms): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uBuild'] = uniforms.uBuild;
    shader.uniforms['uTime'] = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${flight}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float far = away(aStone);
         transformed = aStone.xyz + tumble(aStone, far) * (position - aStone.xyz) * mix(1.0, 0.82, far) + drift(far);`,
      );
  };
  return material;
}
