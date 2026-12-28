import {
  BufferAttribute,
  BufferGeometry,
  Points,
  ShaderMaterial,
  type Color,
  type IUniform,
  type Texture,
} from 'three';
import { asLight, lightCore } from './palette';
import { seededRandom } from './stones';

const count = 46;

/** Sparks that rise around the golem, as from a forge that never quite goes out. */
export function embers(
  color: Color,
  dot: Texture,
  time: IUniform<number>,
  shown: IUniform<number>,
  seed: number,
): Points<BufferGeometry, ShaderMaterial> {
  const random = seededRandom(seed + 71);
  const seat = new Float32Array(count * 3);
  const life = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    const angle = random() * Math.PI * 2;
    const reach = 0.95 + random() * 1.05;
    seat.set([Math.cos(angle) * reach, 0, Math.sin(angle) * reach * 0.8], index * 3);
    life.set([random(), 0.07 + random() * 0.09, 0.5 + random()], index * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(seat, 3));
  geometry.setAttribute('aLife', new BufferAttribute(life, 3));
  const points = new Points(
    geometry,
    asLight(
      new ShaderMaterial({
        uniforms: {
          uTime: time,
          uShown: shown,
          uDot: { value: dot },
          uColor: { value: color },
          uHot: { value: lightCore(color, 0.4) },
        },
        vertexShader: `
          attribute vec3 aLife;
          uniform float uTime;
          uniform float uShown;
          varying float vAge;
          void main() {
            vAge = fract(aLife.x + uTime * aLife.y);
            vec3 at = position;
            at.y += vAge * 3.1;
            at.x += sin(uTime * 0.9 * aLife.z + aLife.x * 40.0) * 0.16 * (0.4 + vAge);
            at.z += cos(uTime * 0.7 * aLife.z + aLife.x * 27.0) * 0.12;
            vec4 view = modelViewMatrix * vec4(at, 1.0);
            gl_Position = projectionMatrix * view;
            gl_PointSize = projectionMatrix[1][1] * 95.0 * aLife.z * (1.0 - 0.6 * vAge) * uShown / -view.z;
          }`,
        fragmentShader: `
          uniform sampler2D uDot;
          uniform vec3 uColor;
          uniform vec3 uHot;
          varying float vAge;
          void main() {
            float light = texture2D(uDot, gl_PointCoord).r;
            float fade = smoothstep(0.0, 0.12, vAge) * smoothstep(1.0, 0.45, vAge);
            gl_FragColor = vec4(mix(uColor, uHot, light * light) * light * fade * 1.25, 0.0);
            #include <colorspace_fragment>
          }`,
      }),
    ),
  );
  points.frustumCulled = false;
  return points;
}
