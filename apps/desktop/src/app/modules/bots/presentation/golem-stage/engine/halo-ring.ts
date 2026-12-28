import {
  Color,
  DoubleSide,
  Group,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type MeshBasicMaterial,
  type Sprite,
  type Texture,
  MeshBasicMaterial as Basic,
} from 'three';
import { halo } from './crown';
import { asLight, lightCore } from './palette';

/** One job in hand: a light that circles the golem. */
export type Spark = { readonly id: string; readonly color: string; readonly waiting: boolean };

type Orb = {
  readonly id: string;
  readonly group: Group;
  readonly core: Mesh<SphereGeometry, MeshBasicMaterial>;
  readonly glow: Sprite;
  readonly tail: Sprite[];
  angle: number;
  size: number;
  leaving: boolean;
  waiting: boolean;
  color: Color;
};

const wide = 1.98;
const deep = 1.5;

/** A luminous ring around the companion. It carries one light per job, and one alone when idle. */
export class HaloRing {
  readonly group = new Group();
  private readonly line: Mesh<TorusGeometry, ShaderMaterial>;
  private readonly haze: Mesh<TorusGeometry, ShaderMaterial>;
  private readonly orbs = new Map<string, Orb>();
  private readonly ball = new SphereGeometry(1, 24, 18);
  private turn = 0.9;
  private shown = 1;
  private level = 0;

  constructor(
    private readonly color: Color,
    private readonly glow: Texture,
    /** The ring itself, and the light that keeps it company when no job does. */
    private readonly drawn: boolean,
  ) {
    this.line = this.hoop(0.0075, 0.95);
    this.haze = this.hoop(0.03, 0.11);
    this.line.visible = drawn;
    this.haze.visible = drawn;
    this.group.add(this.line, this.haze);
    this.align(0.02, false, 1);
    this.setSparks([]);
  }

  /** Flatten the ring while a tool floats above the right hand. */
  align(height: number, level: boolean, ease: number): void {
    this.level += ((level ? 1 : 0) - this.level) * ease;
    this.group.rotation.set(0.26 - 0.1 * this.level, 0, 0.36 - 0.28 * this.level);
    this.group.position.y += (height - this.group.position.y) * ease;
  }

  private hoop(thick: number, strength: number): Mesh<TorusGeometry, ShaderMaterial> {
    const mesh = new Mesh(
      new TorusGeometry(1, thick / wide, 8, 220),
      asLight(
        new ShaderMaterial({
          side: DoubleSide,
          uniforms: {
            uColor: { value: this.color },
            uHot: { value: lightCore(this.color, 0.1) },
            uHead: { value: 0 },
            uStrength: { value: strength },
            uShown: { value: 1 },
          },
          vertexShader: `
          varying float vAngle;
          varying vec3 vN;
          varying vec3 vV;
          void main() {
            vAngle = atan(position.y, position.x);
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vV = normalize(-view.xyz);
            gl_Position = projectionMatrix * view;
          }`,
          fragmentShader: `
          uniform vec3 uColor;
          uniform vec3 uHot;
          uniform float uHead;
          uniform float uStrength;
          uniform float uShown;
          varying float vAngle;
          varying vec3 vN;
          varying vec3 vV;
          void main() {
            float behind = fract((uHead - vAngle) / 6.2831853);
            float trail = pow(1.0 - behind, 2.2);
            float drawn = smoothstep(uShown - 0.02, uShown - 0.05, behind) + step(0.999, uShown);
            float soft = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
            vec3 color = mix(uColor * 0.5, uHot, trail * trail);
            gl_FragColor = vec4(color * uStrength * soft * (0.42 + 0.6 * trail) * clamp(drawn, 0.0, 1.0), 0.0);
            #include <colorspace_fragment>
          }`,
        }),
      ),
    );
    mesh.rotation.x = Math.PI / 2;
    mesh.scale.set(wide, deep, wide);
    return mesh;
  }

  setSparks(sparks: readonly Spark[]): void {
    const list =
      sparks.length > 0
        ? sparks
        : this.drawn
          ? [{ id: 'self', color: `#${this.color.getHexString()}`, waiting: false }]
          : [];
    const kept = new Set(list.map((spark) => spark.id));
    for (const orb of this.orbs.values()) {
      orb.leaving = !kept.has(orb.id);
    }
    list.forEach((spark, index) => {
      const known = this.orbs.get(spark.id);
      if (known !== undefined) {
        known.waiting = spark.waiting;
        return;
      }
      const color = new Color(spark.color);
      const group = new Group();
      const core = new Mesh(this.ball, new Basic({ color: lightCore(color, 0.3) }));
      const glow = halo(this.glow, color, 1, 1.15);
      const tail = Array.from({ length: 9 }, (_, step) =>
        halo(this.glow, color, 0.5 - step * 0.045, 0.32 * (1 - step / 9)),
      );
      group.add(core, glow);
      this.group.add(group, ...tail);
      this.orbs.set(spark.id, {
        id: spark.id,
        group,
        core,
        glow,
        tail,
        angle: -(index / list.length) * Math.PI * 2,
        size: 0,
        leaving: false,
        waiting: spark.waiting,
        color,
      });
    });
  }

  hide(): void {
    this.shown = 0;
  }

  /** Screen anchors for the labels: the world position of each job. */
  positions(): { id: string; at: Vector3 }[] {
    return [...this.orbs.values()]
      .filter((orb) => !orb.leaving && orb.id !== 'self')
      .map((orb) => ({ id: orb.id, at: orb.group.getWorldPosition(new Vector3()) }));
  }

  private place(angle: number, into: Vector3): Vector3 {
    return into.set(Math.cos(angle) * wide, 0, Math.sin(angle) * deep);
  }

  /**
   * `spin` moves the lights around and is 0 for an owner who wants less motion. `real` is the time
   * that passed: with it the lights appear, leave and make room for each other in every case.
   */
  update(at: {
    readonly spin: number;
    readonly real: number;
    readonly time: number;
    readonly speed: number;
    readonly shown: number;
  }): void {
    const { spin, real, time, speed, shown } = at;
    this.shown += (shown - this.shown) * Math.min(1, real * 3);
    this.turn += spin * speed;
    const live = [...this.orbs.values()].filter((orb) => !orb.leaving);
    live.forEach((orb, index) => {
      const goal = -(index / Math.max(1, live.length)) * Math.PI * 2;
      let gap = (goal - orb.angle) % (Math.PI * 2);
      if (gap > Math.PI) gap -= Math.PI * 2;
      if (gap < -Math.PI) gap += Math.PI * 2;
      orb.angle += gap * Math.min(1, real * 2);
    });
    for (const orb of this.orbs.values()) {
      const goal = orb.leaving ? 0 : 1;
      orb.size += (goal - orb.size) * Math.min(1, real * (orb.leaving ? 5 : 3));
      const angle = this.turn + orb.angle;
      const beat = orb.waiting
        ? 1 + 0.28 * Math.sin(time * 5)
        : 1 + 0.05 * Math.sin(time * 2.3 + orb.angle);
      const size = orb.size * beat * this.shown;
      this.place(angle, orb.group.position);
      orb.core.scale.setScalar(0.088 * size + 1e-4);
      orb.glow.scale.setScalar(0.82 * size + 1e-4);
      orb.tail.forEach((sprite, step) => {
        this.place(angle - (step + 1) * 0.055, sprite.position);
        sprite.scale.setScalar((0.4 - step * 0.036) * size + 1e-4);
      });
      if (orb.leaving && orb.size < 0.02) {
        this.group.remove(orb.group, ...orb.tail);
        orb.core.material.dispose();
        orb.glow.material.dispose();
        orb.tail.forEach((sprite) => sprite.material.dispose());
        this.orbs.delete(orb.id);
      }
    }
    const head = this.turn + (live[0]?.angle ?? 0);
    for (const hoop of [this.line, this.haze]) {
      Object.assign(hoop.material.uniforms['uHead'] ?? {}, { value: head });
      Object.assign(hoop.material.uniforms['uShown'] ?? {}, { value: this.shown });
    }
  }

  dispose(): void {
    this.ball.dispose();
    for (const hoop of [this.line, this.haze]) {
      hoop.geometry.dispose();
      hoop.material.dispose();
    }
    for (const orb of this.orbs.values()) {
      orb.core.material.dispose();
      orb.glow.material.dispose();
      orb.tail.forEach((sprite) => sprite.material.dispose());
    }
  }
}
