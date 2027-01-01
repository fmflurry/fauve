import {
  felineLooks,
  felineTraits,
  type FelineTraits,
  defaultSculpt,
  type FelineKind,
  type MascotAppearance,
} from '@fauve/shared';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorkProp } from '@/modules/bots/core/rules/companion-activity';
import { crown, mossTufts } from './crown';
import { baguette, bandana, beret } from './frenchie';
import { boulder, carve, cuts, FacetMap, patch, seededRandom } from './stones';
import { drawSigil, stoneRecipes } from './palette';

const PI = Math.PI,
  TAU = 2 * PI,
  { sin, cos, abs } = Math;
const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z),
  C = (x: T.ColorRepresentation) => new T.Color(x);

type Preset = (typeof felineLooks)[FelineKind];
type Model = Omit<Preset, 'hue' | 'glow' | 'eye'> & {
  hue: string;
  glow: string;
  eye: number;
  look: MascotAppearance;
  glowMap: T.Texture;
};
type XYZ = [number, number, number];
type Node3 = T.Object3D;
function group(parent: Node3, x = 0, y = 0, z = 0) {
  const g = new T.Group();
  parent.add(g);
  g.position.set(x, y, z);
  return g;
}
function mesh(g: Node3, geo: T.BufferGeometry, mat: T.Material, x = 0, y = 0, z = 0) {
  if (!geo.getAttribute('occl') && mat.customProgramCacheKey?.().startsWith('skin'))
    geo.setAttribute(
      'occl',
      new T.BufferAttribute(new Float32Array(geo.getAttribute('position').count), 1),
    );
  const m = new T.Mesh(geo, mat);
  g.add(m);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const baseMat = (x: T.ColorRepresentation) =>
  new T.MeshStandardMaterial({ color: x, roughness: 0.7 });
function skin(
  color: T.ColorRepresentation,
  style: FelineTraits['coat'] | 'bare' = 'bare',
  rough = 0.72,
  stamp = false,
) {
  const mat = baseMat(color);
  mat.roughness = rough;
  mat.customProgramCacheKey = () => 'skin' + style + '-' + stamp;
  mat.onBeforeCompile = (s) => {
    s.vertexShader =
      'varying vec3 rock; varying float ao; attribute float occl;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nrock=position;ao=occl;',
      );
    s.fragmentShader =
      `varying vec3 rock; varying float ao;
  float hash(vec3 p){
    p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);
  }
  float noise(vec3 p){
    vec3 i=floor(p); vec3 f=fract(p); f=f*f*(3.-2.*f);
    vec3 x=vec3(1.,0.,0.), y=x.yxz,z=x.yzx;
    return mix(mix(mix(hash(i),hash(i+x),f.x),mix(hash(i+y),hash(i+x+y),f.x),f.y),
              mix(mix(hash(i+z),hash(i+x+z),f.x),mix(hash(i+y+z),hash(i+1.),f.x),f.y),f.z);
  }
  float spots(vec3 p){
    vec3 a=floor(p);float md=3.;
    for(int k=0;k<8;k++){
      vec3 cell=a+vec3(float(k%2),float((k/2)%2),float(k/4));
      vec3 pt=cell+.52*(vec3(hash(cell),hash(cell+6.),hash(cell-2.))-.5);
      float d=length(pt-p)/(1.+.38*(hash(cell-8.)-.5));
      md=min(md,d);
    }
    return md;
  }
  ` +
      s.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
    vec3 p=rock;float grain=noise(rock*153.);
    float fleck=noise(rock*59.);float chips=noise(rock*24.);
    float dust=grain*.33+fleck*.31+chips*.36;
    diffuseColor.rgb*=max(.25,1.0+(dust-.5)*.8+(noise(p*6.)-.5)*.25- .45*smoothstep(.72,.86,fleck));
    float stoneDot=0.;
    ${
      style === 'spots' || style === 'graphite'
        ? `
      float dist=spots(p*${style === 'spots' ? '3.5' : '3.12'}+vec3(2.13,-.39,3.8)+.066*vec3(chips,noise(p*4.),noise(5.+p*9.)));
      stoneDot=1.-smoothstep(.306,.346,dist);
      ${
        style === 'spots'
          ? `

      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.033,.016,.018)*(dust+.6),stoneDot);
      `
          : `
      stoneDot*=smoothstep(.12,.155,dist);
      diffuseColor.rgb*=1.+stoneDot*1.52;
      `
      }
    `
        : ''
    }
    ${
      style === 'dappled'
        ? `float m=noise(p*2.7+vec3(.7,1.,2.))+.12*(chips-.5);
      diffuseColor.rgb *= mix(1.,.51,smoothstep(.62,.67,m));`
        : ''
    }
    ${
      style === 'stripes'
        ? `
      vec3 p2=vec3(abs(p.x),p.y,p.z);
      float ivory=0.;
      float onyx=0.;
      ${
        stamp
          ? `
        float chin=-p.y+0.14*p.z-.065*p2.x;
        ivory=smoothstep(.502,.535,chin);
        float band=p2.x-.1*cos(4.5*p.y)+.08*sin(p.z*4.)+.022*chips;
        float vert=abs(fract(band*2.65+.65)-.5);
        float gate=clamp(.24+min(0.,p.y-.742)*.68,.0,.35);
        onyx=1.-smoothstep(gate,gate+.046,vert);
        float horiz=p.y-.235*(p2.x-.9)+.099*cos(p2.z*3.4)+.011*fleck;
        float f=abs(fract(horiz*3.+.24)-.5);
        float gate2=clamp((p2.x-.751)*.59+.025,0.,.235)*smoothstep(-.53,-.115,p.y)*(1.-smoothstep(.243,.56,p.y));
        onyx=max(onyx,(1.-smoothstep(gate2,gate2+.038,f))*smoothstep(.762,.855,p2.x));
        onyx*=1.-ivory;
      `
          : `
        float row=abs(fract((p.y+.13*abs(p.x)+.05*sin(p.z*6.)+.015*chips)*4.1)-.5);
        onyx=(1.-smoothstep(.138,.18,row))*smoothstep(-.16,.16,p2.x+.1-p.z*.55);
      `
      }
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.88,.795,.67)*(.62+dust*.71),ivory);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.023,.011,.014)*(.66+dust),onyx);
    `
        : ''
    }
    ${
      style === 'rosettes'
        ? `
      float dist=spots(p*2.87+vec3(3.43,1.3,1.17)+.18*vec3(chips,noise(p*6.),noise(5.+p*11.)));
      float dotMask=(1.-smoothstep(.344,.38,dist))*(.23+.77*smoothstep(.125,.164,dist));
      float frost=1.-smoothstep(.23,.44,-p.y);
      diffuseColor.rgb*=1.-dotMask*frost*.85;
    `
        : ''
    }
    ${
      stamp && (style === 'mask' || style === 'plain' || style === 'gold')
        ? `
       float cheek=smoothstep(.401,.467,-p.y+.10*p.z+.045*cos(6.*p.x))*smoothstep(.2,.48,p.z);
       diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.96,.775,.50)*(.54+dust),cheek);
       ${
         style === 'mask'
           ? `
         float slash=abs(abs(p.x)-.757+p.y*.47);
         diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.058,.024,.016),.8*(1.-smoothstep(.038,.062,slash))*smoothstep(.13,.21,p.y)*smoothstep(.4,.6,p.z));
       `
           : ''
       }
    `
        : ''
    }
    ${
      style === 'gold'
        ? `
       diffuseColor.rgb*=mix(vec3(.64,.42,.29),vec3(1.34,1.31,.84),smoothstep(-.28,.6,p.y+.08*chips));
     `
        : ''
    }
    ${
      style === 'sunset'
        ? `
      // Stepped bands of warm stone, each shadow following the chosen coat color.
      vec2 cell=floor(vec2(abs(p.x),p.y)*10.)/10.;
      float row=cell.y+0.001;
      float tip=step(0.61,row);
      float band=step(0.35,row);
      float dash=step(.73,cell.x)*step(-.4,row)*(1.-step(.14,row))*step(.5,mod(floor(row*10.)+10.,2.));
      float brow=(1.-step(.09,cell.x))*step(.34,row) + step(.16,cell.x)*(1.-step(.38,cell.x))*step(.47,row);
      diffuseColor.rgb*=mix(vec3(1.,.71,.56),vec3(1.12,1.,.89),band);
      diffuseColor.rgb*=mix(vec3(1.),vec3(1.19,1.53,1.09),tip);
      diffuseColor.rgb*=mix(vec3(1.),vec3(.69,.31,.25),max(brow,dash));
    `
        : ''
    }
    diffuseColor.rgb*=1.-ao*.76;
    ${stamp ? 'diffuseColor.rgb*=1.-.33*smoothstep(.5,.8,-p.y);' : ''}
  `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
   vec3 faceNorm=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
   float bumpAmount=(grain-.5)*.045+(chips-.5)*.062;
   normal=normalize(mix(normal,faceNorm,.125)+vec3(bumpAmount,(fleck-.5)*.07,-bumpAmount));
  `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
    float ember=smoothstep(.86,1.,ao)*smoothstep(.55,.79,noise(rock*6.4+1.));
    totalEmissiveRadiance+=vec3(2.6,.59,.049)*ember;`,
        );
  };
  return mat;
}
// The paws stay on the ground as the chest, head and shoulders change proportions.
const felineBuilds = {
  round: { width: 1, height: 1, depth: 1, head: 1, face: 1 },
  tall: { width: 0.86, height: 1.28, depth: 0.9, head: 0.91, face: 1.01 },
  wide: { width: 1.36, height: 0.91, depth: 1.13, head: 1.12, face: 0.91 },
  chunky: { width: 1.6, height: 1.09, depth: 1.46, head: 1.09, face: 0.99 },
  peak: { width: 1.14, height: 1.12, depth: 1, head: 0.9, face: 1.1 },
  pebble: { width: 0.86, height: 0.78, depth: 0.91, head: 1.03, face: 0.92 },
};

/** A smooth skin around its own middle: `a` turns around the front, `b` goes from front to back. */
type Shell = (a: number, b: number) => T.Vector3;
/** Where a ring of seams crosses the shell, for each turn around the front. */
type Ring = (a: number) => number;
type Tabby = {
  /** Turn and size of the dark stones, set between the others as stripes. */
  readonly stripes: readonly (readonly [number, number])[];
  /** Turns of the plain seams. */
  readonly splits: readonly number[];
  /** Half the width of a stripe at each ring. */
  readonly widths: readonly number[];
};

/** Le Fat Chaton in its own shape: a cat loaf on four paws, with no neck and its tail along one side. */
const loafBuild = {
  build: { width: 1, height: 1, depth: 1, head: 1.09, face: 0.99 },
  middle: [0, 0.72, -0.16],
  headHeight: 1.84,
  headFront: 0.2,
  mark: { height: 0.7, depth: 1.105 },
  head: {
    stripes: [
      [-2.86, 0.75],
      [-0.28, 0.75],
      [0.13, 1.05],
      [1.09, 0.85],
      [PI / 2, 1.15],
      [2.05, 0.85],
      [3.01, 1.05],
    ],
    splits: [-2.2, -1.86, -1.3, -0.86],
    widths: [0.034, 0.12, 0.085, 0.03],
  },
  body: {
    stripes: [
      [-2.86, 0.7],
      [-0.28, 0.7],
      [0.12, 1.1],
      [0.56, 0.9],
      [2.58, 0.9],
      [3.02, 1.1],
    ],
    splits: [-2.1, -1.04, 1.16, 1.98],
    widths: [0.03, 0.105, 0.09, 0.03],
  },
} as const;
const loafRings: readonly Ring[] = [
  // The bib runs up under the chin, which hides where the two shells meet.
  (a) => 0.545 - 0.055 * cos(2 * a) + 0.13 * Math.max(0, sin(a)) ** 3,
  (a) => 1.3 + 0.07 * cos(4 * a + 0.8),
  (a) => 2 + 0.06 * cos(5 * a),
  (a) => 2.6 + 0.04 * sin(a * 5),
];

/**
 * Build one seeded stone animal. The generator is local to this model.
 * After a redraw, raise `drawing` in portrait-shelf.ts, or the saved portraits keep the old one.
 */
export function createFeline(look: MascotAppearance, species: FelineKind, glowMap: T.Texture) {
  const preset = felineLooks[species];
  const rand = seededRandom(852 + preset.seed * 47 + look.seed);
  const dark = skin('#30262b', 'bare', 0.52),
    dressed = skin('white', 'bare', 0.88);
  dressed.vertexColors = true;
  const traits = felineTraits({ ...look, species });
  const chunky = look.shape === 'chunky';
  const loaf = chunky && species === 'fat-chaton';
  const build = loaf ? loafBuild.build : felineBuilds[look.shape];
  function rock(g: Node3, mat: T.Material, pos: XYZ, radii: XYZ, turn = 0, n = 22, rough = 0.084) {
    const stone = boulder(v(), v(1, 1, 1), rand, n, rough),
      map = new FacetMap([stone]);
    const geo = carve([stone], cuts.rough, map);
    geo.scale(radii[0] * 1.17, radii[1] * 1.17, radii[2] * 1.17);
    geo.rotateZ(turn);
    geo.translate(...pos);
    const m = mesh(g, geo, mat);
    map.texture.dispose();
    return m;
  }

  function halo(
    glowMap: T.Texture,
    g: Node3,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    color: string,
    opacity: number,
  ) {
    const sprite = new T.Sprite(
      new T.SpriteMaterial({
        map: glowMap,
        color,
        transparent: true,
        blending: T.AdditiveBlending,
        opacity,
        depthWrite: false,
      }),
    );
    g.add(sprite);
    sprite.position.set(x, y, z);
    sprite.scale.set(w, h, 1);
    return sprite;
  }

  const sPow = (a: number, k: number) => Math.sign(a) * Math.pow(Math.abs(a), k);
  const rx = 1.226,
    ry = 0.876,
    rz = 0.946;
  function surface(a: number, b: number) {
    const h = sin(b),
      s = sin(a),
      c = cos(a);
    return v(
      rx * sPow(c * h, 0.918) * (1 - 0.1 * s * h),
      ry * sPow(s * h, 0.924),
      rz * sPow(cos(b), 0.92),
    );
  }
  /** Broad and low, with a flat underside. */
  function loafShell(a: number, b: number) {
    const h = sin(b),
      rise = sin(a) * h;
    // The underside is squarer than the back, so that the loaf sits instead of balancing.
    const up = sPow(rise, rise > 0 ? 0.88 : 0.6);
    return v(
      1.62 * sPow(cos(a) * h, 0.84) * (1 - 0.16 * Math.max(0, up)),
      up * (up > 0 ? 0.8 : 0.7),
      1.27 * sPow(cos(b), 0.86),
    );
  }
  /** One bevelled stone of a shell, between two rings and two seams that run across them. */
  function plate(
    shell: Shell,
    [near, far]: readonly [Ring, Ring],
    [from, to]: readonly [readonly number[], readonly number[]],
    i: number,
    across = 22,
    along = 20,
  ) {
    const lift = 0.013 * rand();
    return patch(
      across,
      along,
      (u, t) => {
        const f = t * t * (3 - 2 * t);
        const aa = from[i] * (1 - u) + from[i + 1] * u,
          bb = to[i] * (1 - u) + to[i + 1] * u;
        const a = aa + (bb - aa) * f;
        const theta = near(a) * (1 - t) + far(a) * t;
        const p = shell(a, theta);
        const edge = Math.min(u, 1 - u, t, 1 - t);
        const convex = 0.042 * Math.pow(Math.max(0, 1 - edge / 0.104), 2);
        const rough =
          0.007 * (sin(9 * p.x + 4 * p.z) + cos(7 * p.y + 9 * p.z)) +
          0.004 * sin(15 * p.x - 10 * p.y);
        const bevel = convex + 0.06 * Math.pow(Math.max(0, 1 - edge / 0.045), 2);
        const fac = 1 + lift + rough - bevel;
        return [p.multiplyScalar(fac), Math.min(1, bevel * 13 + 0.11 * rand() * 0.1)];
      },
      true,
    );
  }
  /** The stone that closes a shell at the back. */
  function cap(shell: Shell, ring: Ring) {
    return patch(
      88,
      18,
      (u, t) => {
        const a = u * TAU,
          b = ring(a) * (1 - t) + PI * t;
        const bevel = 0.107 * Math.max(0, 1 - t / 0.12) ** 2;
        return [
          shell(a, b).multiplyScalar(1.006 + 0.012 * sin(a * 4) * sin(t * PI) - bevel),
          Math.min(1, bevel * 13),
        ];
      },
      true,
    );
  }
  /** A shell whose stripes are stones of their own. One geometry, tinted stone by stone. */
  function inlaid(shell: Shell, rings: readonly Ring[], { stripes, splits, widths }: Tabby) {
    const turns = [
      ...stripes.map(([turn, size]) => ({ turn, size, dark: true })),
      ...splits.map((turn) => ({ turn, size: 0, dark: false })),
    ].sort((one, other) => one.turn - other.turn);
    const dark = turns.flatMap((seam) => (seam.dark ? [true, false] : [false]));
    const seams = widths.map((wide, k) => {
      const edges = turns.flatMap((seam) => {
        const at = seam.turn + 0.07 * sin(3 * seam.turn + 1.9 * k);
        return seam.dark ? [at - wide * seam.size, at + wide * seam.size] : [at];
      });
      return [...edges, edges[0] + TAU];
    });
    const stones: T.BufferGeometry[] = [];
    const set = (geo: T.BufferGeometry, stripe: boolean) => {
      geo.computeBoundingBox();
      // Lighter on the back, as if the oven had been hotter below.
      const high = geo.boundingBox?.getCenter(v()).y ?? 0;
      const tint = stripe
        ? loafTints.stripe
        : loafTints.low
            .clone()
            .lerp(loafTints.high, T.MathUtils.smoothstep(high, -0.45, 0.75))
            .multiplyScalar(0.93 + 0.14 * rand());
      const paint = new Float32Array(geo.getAttribute('position').count * 3);
      for (let at = 0; at < paint.length; at += 3) tint.toArray(paint, at);
      geo.setAttribute('color', new T.BufferAttribute(paint, 3));
      stones.push(geo);
    };
    for (let k = 0; k + 1 < rings.length; k++)
      dark.forEach((stripe, i) =>
        set(
          plate(shell, [rings[k], rings[k + 1]], [seams[k], seams[k + 1]], i, stripe ? 8 : 14, 14),
          stripe,
        ),
      );
    set(cap(shell, rings[rings.length - 1]), false);
    const shellStones = mergeGeometries(stones);
    stones.forEach((geo) => geo.dispose());
    return shellStones;
  }
  function brow(a: number) {
    const t = abs(cos(a)),
      d = sin(a);
    return (
      0.723 -
      0.091 * (1 - t * t) -
      0.181 * Math.exp((-t * t) / 0.105) * (d > 0 ? 1 : 0.43) +
      0.089 * Math.sin(2 * a) ** 2 * (d > 0 ? 1 : -1.55)
    );
  }
  function helm(parent: Node3, opt: Model, mat: T.Material) {
    const { glowMap } = opt;
    const moss = C(opt.look.moss);
    // Bevel individual shell plates into the visor and interlock the bands on the crown.
    const bands = [
      [0, 0.66, 1.36, 1.88, 2.52, 3.18, 3.88, 4.4, 5.04, 5.63, TAU],
      [0.1, 0.79, 1.15, 1.95, 2.4, 3.07, 3.75, 4.26, 5.18, 5.7, TAU + 0.1],
      [-0.055, 0.46, 1.29, 1.92, 2.46, 3.28, 3.84, 4.42, 5.02, 5.92, TAU - 0.055],
      [0.1, 0.68, 1.12, 1.8, 2.57, 3.21, 3.73, 4.56, 5.14, 5.75, TAU + 0.1],
    ];
    const rings: Ring[] = [
      brow,
      (a) => 1.51 + 0.105 * cos(4 * a + 0.8) + 0.052 * sin(5 * a),
      (a) => 2.3 + 0.1 * cos(5 * a),
      (a) => 2.664 + 0.06 * sin(a * 5),
    ];
    if (loaf) mesh(parent, inlaid(surface, rings, loafBuild.head), mat);
    else {
      for (let k = 0; k < 3; k++)
        for (let i = 0; i < 10; i++)
          mesh(parent, plate(surface, [rings[k], rings[k + 1]], [bands[k], bands[k + 1]], i), mat);
      mesh(parent, cap(surface, rings[3]), mat);
    }
    const c = group(parent, -0.07, 0.88, 0.04);
    if (loaf) {
      // The sprout grows from the beret, as its stem.
      const hat = group(parent, -0.04, 0.79, 0.05);
      hat.rotation.set(0.12, 0, 0.16);
      mesh(hat, beret(), dressed);
      hat.add(c);
      c.position.set(-0.03, 0.47, 0);
      c.scale.setScalar(0.6);
    }
    const foliage = crown(opt.look.sprout, { moss, eyes: C(opt.glow) }, glowMap, opt.seed + 4);
    c.add(foliage);
    foliage.scale.set(0.86, 0.78, 0.85);
    const base = new T.SphereGeometry(1, 32, 14);
    base.scale(0.315, 0.097, 0.285);
    base.translate(0, -0.021, 0);
    mesh(c, base, baseMat('#4b660f'));
    const tufts = mossTufts(
      base,
      () => 0,
      [{ at: v(0, 0.067, 0), reach: 0.336, count: 1460 }],
      moss,
      5,
    );
    tufts.scale.y = 0.74;
    c.add(tufts);
    return foliage;
  }

  function visor(g: Node3, o: Model) {
    const uniforms = {
      eyes: { value: C(o.glow) },
      shape: { value: sculpt.gaze === 'keen' ? 1 : sculpt.gaze === 'gentle' ? -1 : 0 },
      shut: { value: 0 },
      glee: { value: o.eye },
      look: { value: new T.Vector2() },
    };
    const glass = new T.ShaderMaterial({
      uniforms,
      vertexShader: `varying vec3 p;varying vec3 n;
 void main(){p=position;n=normalMatrix*normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 p;varying vec3 n;
 uniform vec3 eyes;uniform float shut;uniform float glee;uniform float shape;uniform vec2 look;
 float curve(vec2 xy,vec2 a,vec2 b,vec2 c,float r){
   vec2 last=a;float d=9.;
   for(int i=1;i<=9;i++){
     float t=float(i)/9.;
     vec2 next=mix(mix(a,b,t),mix(b,c,t),t),v=next-last;
     vec2 w=xy-last;
     d=min(d,length(w-v*clamp(dot(w,v)/dot(v,v),0.,1.)));
     last=next;
   }
   return d-r;
 }
 void main(){
   vec2 q=p.xy-look; q.x=abs(q.x);
   float lift=glee*(1.-shut);
   vec2 e=q-vec2(.393,.039);
   float oval=length(vec2(e.x,(e.y-.28*shape*e.x)*(.53+.22*abs(shape)+shut*.42)))-.091;
   float happy=curve(e,vec2(-.158,-.043),vec2(0.,.255),vec2(.158,-.043),.038);
   float eye=mix(mix(oval,happy,lift),curve(e,vec2(-.125,.0),vec2(.0,-.053),vec2(.125,0.),.019),shut);
   vec2 f=p.xy-.63*look;f.x=abs(f.x);
   float smile=curve(f,vec2(0.,-.164),vec2(.07,-.286),vec2(.15,-.181+glee*.015),.013);
   float nose=max(length(vec2(f.x,(f.y+.11)*1.9))-.079,(-f.y-.17)+f.x*.69);
   float d=min(eye,min(smile,nose));
   vec3 tint=pow(eyes,vec3(.46));
   vec3 shade=vec3(.004,.0027,.006)+.022*tint*(1.-abs(n.y))*.27;
   shade+=vec3(.11,.10,.118)*pow(max(dot(normalize(n),normalize(vec3(-.26,.65,.76))),0.),30.);
   float lit=smoothstep(.35,.52,p.z);
   vec3 col=shade+lit*(mix(tint,vec3(1.),.24)*2.1*(1.-smoothstep(-.006,.007,d))+eyes*(.35*exp(-26.*max(0.,d))+.067*exp(-8.*max(0.,d))));
   ${
     traits.coat === 'sunset'
       ? `
     vec2 pix = abs(f-vec2(.471,-.122));
     float cheek=(1.-smoothstep(.102,.11,pix.x))*(1.-smoothstep(.033,.039,pix.y));
     col+=vec3(.93,.18,.07)*(cheek*.6+.22*exp(-16.*length(pix)))*lit;
   `
       : ''
   }
   gl_FragColor=vec4(col,1.);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
 }`,
    });
    const geo = patch(96, 60, (a, b) => [surface(a * TAU, b * PI).multiplyScalar(0.947)], true);
    mesh(g, geo, glass);
    return uniforms;
  }
  function wedge(
    g: Node3,
    mat: T.Material,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    w: number,
    dep: number,
    curve = 0,
  ) {
    const zaxis = v(0, 0, 1),
      base = v(x, y, z),
      axis = v(dx, dy, 0),
      side = v(-dy, dx, 0).normalize();
    const geo = patch(14, 15, (a, t) => {
      const angle = a * TAU;
      const r = Math.pow(Math.max(0.004, 1 - t), 0.62) * Math.min(1, 0.48 + t * 4);
      const p = base
        .clone()
        .addScaledVector(axis, t)
        .addScaledVector(side, w * r * cos(angle) + curve * t * t)
        .addScaledVector(zaxis, r * dep * sin(angle) - t * 0.075);
      return [p, 0.24 * (1 - t)];
    });
    return mesh(g, geo, mat);
  }
  /** Three flat sides that melt into each other at the corners, one of them up. */
  function triangle(a: number) {
    const sum = [-PI / 2, PI / 6, (5 * PI) / 6].reduce(
      (all, side) => all + Math.max(0, cos(a - side)) ** 5,
      0,
    );
    return sum ** (-1 / 5);
  }
  function ear(head: Node3, s: number, base: T.Material, shade: T.Material, rim: T.Material) {
    const lynx = traits.ears === 'tufted',
      caracal = traits.ears === 'plumed',
      pointed = traits.ears === 'pointed',
      catlike = loaf && pointed;
    const root = group(
      head,
      s * (catlike ? 0.68 : lynx ? 0.805 : 0.883),
      catlike ? 0.72 : lynx ? 0.628 : 0.58,
      -0.075,
    );
    const radii = catlike
      ? [0.32, 0.31]
      : pointed
        ? [0.46, 0.53]
        : caracal
          ? [0.376, 0.6]
          : lynx
            ? [0.465, 0.485]
            : traits.ears === 'small'
              ? [0.373, 0.388]
              : [0.446, 0.46];
    // Carved outer lip with an inset darker bowl.
    const profile = [
      [0.006, -0.254],
      [0.48, -0.223],
      [0.83, -0.146],
      [0.985, -0.055],
      [1, 0.062],
      [0.955, 0.15],
      [0.77, 0.221],
      [0.676, 0.207],
      [0.62, 0.178],
      [0.566, 0.113],
      [0.38, 0.025],
      [0.001, -0.017],
    ];
    for (let i = 0; i < profile.length - 1; i++) {
      const geo = patch(34, 3, (u, t) => {
        const r = profile[i][0] * (1 - t) + profile[i + 1][0] * t;
        const z = profile[i][1] * (1 - t) + profile[i + 1][1] * t;
        const a = u * TAU,
          d = sin(a);
        let k = catlike
          ? triangle(a)
          : pointed
            ? 1 - 0.222 * sin(3 * a)
            : lynx || caracal
              ? 1 - 0.158 * sin(3 * a)
              : 1;
        k *= 1 + 0.021 * cos(5 * a) + 0.011 * sin(9 * a);
        const p = v(radii[0] * r * cos(a) * k, radii[1] * r * d * k, z);
        if (lynx) {
          p.x *= 1.04;
          p.y *= 1.18;
        }
        return [p, i < 7 ? 0 : (i - 7) * 0.18];
      });
      mesh(root, geo, caracal ? (i >= 8 ? base : rim) : i >= 8 ? shade : base);
    }
    if (caracal) {
      wedge(root, rim, 0, 0.54, 0, 0.17 * s, 0.66, 0.08, 0.096, -s * 0.07);
      wedge(root, rim, 0.03 * s, 0.52, -0.03, 0.27 * s, 0.49, 0.075, 0.05, -s * 0.06);
    } else if (lynx) {
      for (let i = -1; i <= 1; i++)
        wedge(
          root,
          dark,
          s * i * 0.034,
          0.585,
          -0.04,
          0.132 * s * i,
          0.531 - 0.101 * (i + 1) * 0.6,
          0.083,
          0.086,
          -i * s * 0.06,
        );
      rock(root, rim, [0, 0.543, 0], [0.126, 0.134, 0.119], 0.2);
    } else if (traits.coat === 'spots' && traits.ears === 'round')
      rock(root, shade, [s * 0.238, 0.271, -0.018], [0.115, 0.074, 0.11], -s * 0.71);
    return root;
  }
  function tail(root: Node3, o: Model, main: T.Material, accent: T.Material) {
    const short = traits.tail === 'bob',
      tassel = traits.tail === 'tassel',
      s = o.tail;
    const out = loaf && short ? 0.78 : (build.width - 1) * (short ? 0.7 : 0.14);
    const rig = group(root, s * out, 0, -0.54);
    const pts = (
      short
        ? [
            [0.52, 0.45, 0.07],
            [1, 0.37, -0.15],
            [1.12, 0.367, 0.12],
            [1.19, 0.435, 0.22],
          ]
        : loaf
          ? [
              [0.75, 0.32, -0.42],
              [1.3, 0.25, -0.3],
              [1.68, 0.21, 0.14],
              [1.76, 0.21, 0.72],
              [1.72, 0.25, 1.2],
              [1.66, 0.46, 1.46],
              [1.68, 0.74, 1.5],
            ]
          : [
              [0.5, 0.4, 0.1],
              [1, 0.23, -0.09],
              [1.48, 0.21, 0.03],
              [1.81, 0.42, 0.18],
              [1.88, 0.84, 0.3],
              [1.62, 1.122, 0.37],
              [1.36, 1.012, 0.42],
            ]
    ).map(([x, y, z]) => v(x * s, y, z));
    const line = new T.CatmullRomCurve3(pts),
      pieces: T.Group[] = [];
    const wrapped = loaf && !short;
    const total = short ? 4 : wrapped ? 11 : 9;
    const lengths: number[] = [];
    for (let i = 0; i < total; i++) {
      const a = line.getPointAt(i / total),
        b = line.getPointAt((i + 1) / total);
      const p = group(rig);
      const w =
        traits.tail === 'bushy'
          ? 0.225
          : tassel && i === total - 1
            ? 0.24
            : short
              ? 0.202
              : 0.176 + 0.009 * cos(i * 0.7);
      const length = a.distanceTo(b);
      lengths.push(length);
      const geo = patch(
        14,
        14,
        (u, t) => {
          const ang = u * TAU;
          let r = 1 - 0.18 * Math.pow(2 * t - 1, 6);
          if (i === total - 1 && t > 0.37)
            r = Math.sqrt(Math.max(0.0001, 1 - ((t - 0.37) / 0.63) ** 2)) * 1.035;
          // Along a tight curl the stones need more of each other to stay in touch.
          const reach = wrapped ? 1.42 : 1.14;
          const pt = v(w * r * cos(ang), length * (t - 0.5) * reach, w * r * sin(ang));
          return [pt, 0.55 * Math.pow(2 * t - 1, 8)];
        },
        true,
      );
      mesh(
        p,
        geo,
        (traits.tail === 'ringed' && i % 2 === 1) ||
          (short && i === 3) ||
          (tassel && i === total - 1)
          ? accent
          : main,
      );
      pieces.push(p);
    }
    return (t: number) => {
      const knots = Array.from({ length: total + 1 }, (_, i) => {
        const u = i / total,
          pt = line.getPointAt(u);
        if (wrapped) {
          // Only the tip taps: the rest lies against the body.
          pt.y += u ** 5 * 0.13 * (1 + sin(t * 1.6));
          pt.x += u ** 5 * 0.06 * cos(t * 1.6) * s;
          return pt;
        }
        pt.y += u * u * 0.16 * (1 + sin(t * 1.6 + u * 3));
        pt.x += 0.12 * u * u * cos(t * 1.6 + u * 3) * s;
        pt.z += 0.44 * u * u * sin(t * 1.37 + u * 3);
        return pt;
      });
      pieces.forEach((g, i) => {
        g.position.lerpVectors(knots[i], knots[i + 1], 0.5);
        const axis = knots[i + 1].clone().sub(knots[i]);
        g.scale.y = axis.length() / lengths[i];
        g.quaternion.setFromUnitVectors(v(0, 1, 0), axis.normalize());
      });
    };
  }
  function paw(g: Node3, mat: T.Material, pads?: T.Material) {
    for (let j = -1; j < 2; j++)
      rock(
        g,
        mat,
        [0.177 * j, -0.894 + 0.015 * abs(j), 0.193 - 0.028 * abs(j)],
        [0.121, 0.189, 0.246],
        0.03 * j,
        31,
        0.022,
      );
    rock(g, mat, [0, -0.834, 0.109], [0.283, 0.226, 0.237], 0, 20);
    if (!pads) return;
    for (let i = -1; i <= 1; i++)
      rock(
        g,
        pads,
        [i * 0.147, -1.032 + 0.018 * abs(i), 0.188 - 0.03 * abs(i)],
        [0.055, 0.042, 0.063],
        0,
        14,
      );
  }
  function mascot(o: Model) {
    const g = new T.Group(),
      body = group(g),
      head = group(body, 0, 2.025, 0),
      lynx = traits.ruff === 'tufts';
    const torso = group(body);
    torso.scale.set(build.width, build.height, build.depth);
    head.scale.set(build.head, build.face, 1);
    const headHeight = loaf
      ? loafBuild.headHeight
      : 1.968 + (build.height - 1) * 1.13 + (build.face - 1) * 0.63 + (chunky ? 0.06 : 0);
    head.position.y = headHeight;
    if (loaf) head.position.z = loafBuild.headFront;
    // The stripes of the loaf are stones, so its shader has none to paint.
    const coat = inlay ? 'bare' : traits.coat;
    const main = skin(o.hue, coat, traits.coat === 'graphite' ? 0.46 : 0.8),
      mild = skin(o.hue),
      shade = skin(o.dark),
      pad = skin(traits.accent);
    const mask = skin(o.hue, coat, traits.coat === 'graphite' ? 0.41 : 0.75, true);
    mask.vertexColors = loaf;
    const stone = stoneRecipes[sculpt.stone];
    if (inlay) {
      main.color.multiply(loafTints.limb);
      mild.color.multiply(loafTints.limb);
      shade.color.copy(C(o.hue).multiply(loafTints.stripe));
    }
    for (const layer of inlay ? [mask, main, mild, shade] : [mask, main, mild]) {
      layer.roughness = stone.roughness;
      layer.color.multiplyScalar(stone.shade / stoneRecipes[preset.stone].shade);
    }
    if (traits.ruff === 'mane') {
      const mane = skin(C(o.hue).lerp(C(o.dark), 0.62));
      for (let j = 0; j < 20; j++) {
        const a = (TAU * j) / 20;
        if (sin(a) > 0.93) continue;
        rock(
          head,
          j % 3 === 0 ? mane : shade,
          [1.09 * cos(a), 0.83 * sin(a), -0.13],
          [0.469, 0.31, 0.324],
          a + 0.19,
          20,
        );
      }
    }
    const leaf = helm(head, o, mask),
      eyes = visor(head, o);
    const feet: T.Group[] = [];
    const arms: T.Group[] = [],
      ears: T.Group[] = [];
    const flick = tail(g, o, main, traits.coat === 'spots' ? dark : shade);
    for (const s of [-1, 1]) {
      const earRoot = ear(head, s, mild, traits.ears === 'pointed' ? pad : shade, dark);
      ears.push(earRoot);
      if (traits.coat === 'spots') {
        // A dark taper inlaid in each cheek.
        const geo = patch(
          9,
          24,
          (rad, u) => {
            const x = 0.479 + 0.122 * Math.sin(1.69 * u),
              y = -0.225 - 0.485 * u;
            const h = Math.abs(y / ry) ** (1 / 0.924),
              l = (x / (rx * (1 + 0.1 * h))) ** (1 / 0.918);
            const z = rz * Math.pow(1 - h * h - l * l, 0.46);
            const depth = 1.003 - 0.075 * (1 - u) ** 7 - 0.065 * u ** 7;
            const p = v(s * x, y, z).multiplyScalar(depth);
            const side = v(1, 0.28 * (1 - u), -s * 0.3).normalize();
            const outward = v((s * x) / rx, y / ry, z / rz).normalize();
            p.addScaledVector(side, 0.061 * Math.sin(TAU * rad));
            p.addScaledVector(outward, 0.036 * Math.cos(TAU * rad));
            return [p];
          },
          true,
        );
        mesh(head, geo, dark);
      }
      if (traits.ruff === 'fluffy') {
        const ruff = group(head);
        ruff.scale.x = s;
        wedge(ruff, pad, 0.89, -0.095, 0.126, 0.525, -0.206, 0.251, 0.27, 0.047);
        wedge(ruff, pad, 0.87, -0.27, 0.14, 0.394, -0.356, 0.22, 0.262, 0.015);
      }
      if (lynx) {
        const plume = group(head);
        plume.scale.x = s;
        wedge(plume, main, 0.81, 0.19, 0.09, 0.55, -0.14, 0.258, 0.302, -0.025);
        wedge(plume, pad, 0.82, -0.075, 0.095, 0.705, -0.297, 0.257, 0.388, 0.032);
        wedge(plume, mild, 0.84, -0.275, 0.1, 0.497, -0.414, 0.243, 0.336, 0.052);
        wedge(plume, pad, 0.73, -0.37, 0.136, 0.275, -0.561, 0.255, 0.327, 0.055);
        rock(plume, shade, [0.96, -0.12, 0.525], [0.226, 0.15, 0.115], -0.47, 13);
      }
      if (loaf) {
        // Front legs that flank the bib, and back paws that peek out from under the flanks.
        const pivot = group(body, s * 0.77, 1.05, 0.82);
        arms.push(pivot);
        rock(pivot, main, [0, -0.2, 0], [0.27, 0.36, 0.27], 0.1 * s);
        rock(pivot, main, [0, -0.52, 0.05], [0.25, 0.38, 0.25], -0.1 * s);
        paw(group(pivot, 0, 0, 0.02), pad, shade);
        const foot = group(g, s * 1.12, 0.97, 0.4);
        foot.rotation.y = s * 0.5;
        foot.scale.setScalar(0.9);
        paw(foot, pad);
        feet.push(foot);
        continue;
      }
      const hip = group(g, s * 0.649 * build.width, 0, 0);
      hip.scale.set(chunky ? 1.12 : 1, Math.min(build.height, 1.04), build.depth);
      rock(hip, main, [0, 0.43, -0.11], [0.414, 0.475, 0.47], 0.195 * s);
      rock(hip, chunky ? pad : mild, [s * 0.049, 0.183, 0.09], [0.283, 0.207, 0.324], -0.05 * s);
      const pivot = group(
        body,
        s * (chunky ? 0.79 : 0.45 * build.width),
        chunky ? 0.91 : 1.053 * build.height,
        chunky ? 0.63 : 0.404 * build.depth,
      );
      pivot.scale.set(chunky ? 1.14 : 1, chunky ? 0.86 : build.height, chunky ? 1.07 : 1);
      arms.push(pivot);
      rock(pivot, main, [0, -0.139, 0.025], [0.262, 0.33, 0.278], 0.1 * s);
      rock(pivot, main, [0, -0.484, 0.075], [0.234, 0.383, 0.248], -0.13 * s);
      const socks = chunky || traits.accent !== preset.paw || [2, 4, 6, 8, 9].includes(preset.seed);
      paw(pivot, socks ? pad : mild, shade);
    }
    let bread: T.Mesh | undefined;
    if (loaf) {
      const shell = group(torso, ...loafBuild.middle);
      mesh(shell, inlaid(loafShell, loafRings, loafBuild.body), mask);
      // Dark behind the seams, as the visor is behind those of the head.
      mesh(
        shell,
        patch(40, 24, (u, t) => [loafShell(u * TAU, PI * t).multiplyScalar(0.88), 0.8], true),
        dark,
      );
      const bib = patch(
        48,
        14,
        (u, t) => [loafShell(u * TAU, (loafRings[0](u * TAU) + 0.03) * t).multiplyScalar(0.965)],
        true,
      );
      mesh(shell, bib, pad);
      mesh(body, bandana(), dressed);
      bread = mesh(body, baguette(), dressed, -1.06, 0.98, 0.84);
      bread.name = 'baguette';
      bread.rotation.set(0, -0.42, -0.58);
    } else if (chunky) {
      // A low, broad belly, a cream bib and tiny tucked paws.
      const belly = new T.SphereGeometry(1, 36, 23);
      belly.scale(0.9, 0.725, 0.75);
      mesh(torso, belly, main, 0, 0.717, -0.036);
      const bib = new T.SphereGeometry(1, 32, 20);
      bib.scale(0.55, 0.53, 0.288);
      mesh(torso, bib, pad, 0, 0.61, 0.486);
    } else {
      rock(torso, main, [0, 0.731, -0.079], [0.775, 0.76, 0.706], 0, 35, 0.057);
      rock(torso, shade, [0, 0.523, 0.249], [0.588, 0.526, 0.414], 0, 30);
      rock(torso, mild, [0, 0.879, 0.479], [0.42, 0.45, 0.285], 0.13, 18, 0.03);
    }
    const markHeight = loaf ? loafBuild.mark.height : chunky ? 0.716 : 0.86 * build.height;
    const markDepth = loaf ? loafBuild.mark.depth : 0.805 * build.depth;
    // Project the selected symbol onto a polished stone medallion.
    const tile = new T.CanvasTexture(drawSigil((o.look.sculpt ?? defaultSculpt).sigil, 256));
    const mark = new T.ShaderMaterial({
      uniforms: { ink: { value: tile }, lit: { value: C(o.glow) } },
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader:
        'varying vec2 st;void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `uniform sampler2D ink;uniform vec3 lit;varying vec2 st;
 void main(){vec2 rg=texture2D(ink,st).rg;gl_FragColor=vec4((pow(lit,vec3(.55))*rg.x*1.16+lit*rg.y*.3),1.);
 #include <colorspace_fragment>
 }`,
    });
    const rune = mesh(body, new T.PlaneGeometry(0.505, 0.505), mark, 0, markHeight, markDepth);
    rune.castShadow = false;
    const magic = halo(
      o.glowMap,
      body,
      0,
      markHeight + 0.014,
      markDepth - 0.017,
      0.85,
      0.85,
      o.glow,
      0.51,
    );
    const point = new T.PointLight(o.glow, 0.23, 1.23, 1.8);
    body.add(point);
    point.position.set(0, markHeight + 0.02, markDepth + 0.329);

    return {
      o,
      g,
      head,
      headHeight,
      torso,
      body,
      eyes,
      ears,
      flick,
      arms,
      bread,
      feet,
      leaf,
      magic,
      point,
      tile,
    };
  }

  const sculpt = look.sculpt ?? defaultSculpt;
  const inlay = loaf && traits.coat === 'sunset';
  const loafTints = inlay
    ? {
        low: new T.Color(0.9, 0.72, 0.5),
        high: new T.Color(1.08, 1.2, 0.92),
        limb: new T.Color(0.96, 0.9, 0.64),
        stripe: new T.Color(0.46, 0.17, 0.16),
      }
    : { low: C('white'), high: C('white'), limb: C('white'), stripe: C('white') };
  const m = mascot({
    ...preset,
    hue: look.color,
    glow: look.eyes,
    eye: sculpt.gaze === 'bright' ? 1 : 0,
    look,
    glowMap,
  });
  const { o, g, head, body, eyes, ears, flick, arms, leaf, magic, point } = m;
  const i = preset.seed - 1;
  function animate(
    t: number,
    px = 0,
    py = 0,
    delight = 0,
    shut = 0,
    happy = false,
    lit = 1,
    voice = 0,
  ) {
    const u = t * o.tempo + i * 1.95,
      breath = sin(u * 2.15),
      tempo = sin(u * 1.3);
    const a = Math.max(0, Math.min(1, 1 - delight / 1.82));
    const wave = Math.min(1, Math.pow(sin(PI * a), 2) * 3.1);
    const greeting = sin(a * PI) ** 2;
    body.position.y = 0.018 * breath + 0.043 * greeting;
    body.rotation.z = 0.064 * wave;
    head.rotation.order = 'YXZ';
    head.rotation.x = -0.028 + 0.03 * tempo - 0.15 * py + wave * 0.045 * sin(a * 22);
    head.rotation.y = px * 0.28 + 0.053 * sin(u * 0.98) + wave * 0.094;
    head.rotation.z = o.lean + 0.025 * sin(u * 1.56) - wave * 0.198;
    head.position.y = m.headHeight + 0.013 * tempo;
    if (chunky) {
      m.torso.scale.x = build.width * (1 + 0.013 * breath);
      m.torso.scale.z = build.depth * (1 + 0.017 * breath);
    }
    leaf.rotation.z = 0.07 * sin(2.4 * u) + 0.18 * wave * sin(a * 19);
    leaf.rotation.x = 0.065 * sin(1.7 * u + 0.7);
    for (const [j, ear] of ears.entries()) {
      const s = j === 0 ? -1 : 1;
      const twitch = (sin(1.98 * u + j + 1.3 * i) * 0.5 + 0.5) ** 32;
      ear.rotation.z =
        -s *
        ((traits.ears === 'tufted'
          ? 0.353
          : traits.ears === 'plumed'
            ? 0.28
            : traits.ears === 'pointed'
              ? loaf
                ? 0.33
                : 0.21
              : 0.56) +
          0.03 * tempo +
          0.17 * twitch +
          0.22 * greeting);
      ear.rotation.y = s * (0.21 + 0.08 * sin(u * 1.7) + 0.19 * wave);
    }
    arms[0].rotation.z = 0.15 - wave * 0.105;
    arms[0].rotation.x = -0.103;
    arms[1].rotation.order = 'ZXY';
    arms[1].rotation.z = -0.15 + wave * (2.15 + 0.3 * sin(24 * a));
    arms[1].rotation.x = -0.103 - wave * 0.475;
    eyes.shut.value = shut;
    eyes.glee.value = Math.max(o.eye, wave, happy ? 1 : 0);
    eyes.look.value.set(px * 0.05 + 0.011 * tempo, py * 0.046 + 0.012 * breath);
    flick(u);
    magic.material.opacity = 0.174 + 0.037 * breath + 0.22 * wave;

    point.intensity = (0.078 + 0.016 * breath + 0.14 * wave + 0.15 * voice) * lit;
    magic.visible = sculpt.sigil !== 'none';
    magic.material.opacity *= lit + voice;
  }
  animate(0);
  return {
    group: g,
    /** How much lower than the rig expects the head sits, for what is held up to it. */
    sink: loaf ? 0.22 : 0,
    /** Front left, front right, then the back paws of the loaf. */
    paws: [...arms, ...m.feet],
    animate,
    useProp(prop: WorkProp | null, time: number, shown: number) {
      if (m.bread) m.bread.visible = prop === null;
      if (prop !== 'laptop') return;
      const tap = 0.15 * sin(time * 13);
      for (const [j, arm] of arms.entries()) {
        const side = j === 0 ? -1 : 1;
        arm.rotation.x = T.MathUtils.lerp(arm.rotation.x, -1.02 + side * tap, shown);
        arm.rotation.z = T.MathUtils.lerp(arm.rotation.z, side * (chunky ? 0.03 : 0.39), shown);
      }
    },
    dispose() {
      const mats = new Set<T.Material>([dark, dressed]);
      g.traverse((p) => {
        if (p instanceof T.Mesh) p.geometry.dispose();
        if (p instanceof T.InstancedMesh) p.dispose();
        if (p instanceof T.Mesh || p instanceof T.Sprite) {
          for (const mat of Array.isArray(p.material) ? p.material : [p.material]) mats.add(mat);
        }
      });
      mats.forEach((mat) => mat.dispose());
      m.tile.dispose();
    },
  };
}
