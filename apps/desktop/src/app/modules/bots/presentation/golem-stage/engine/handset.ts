import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DynamicDrawUsage,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  QuadraticBezierCurve3,
  RingGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { asLight, lightCore } from './palette';

/** Between the two cups of the handset. */
const long = 0.98;
const turns = 15;
const along = 210;
const around = 6;
const waves = 3;

export type HandsetBeat = {
  readonly time: number;
  /** 0 is put away, 1 is in the hand. */
  readonly shown: number;
  /** 0 is held off, 1 is at the ear. */
  readonly near: number;
  /** 1 while it rings. */
  readonly ringing: number;
  /** Below 0 the sound comes in at the ear, above 0 it leaves by the mouth. */
  readonly sound: number;
  readonly level: number;
};

export type Grip = { readonly at: Vector3; readonly turn: Vector3 };

/** The telephone of a call: a lacquered handset, its coiled cord, and the sound around it. */
export class Handset {
  readonly group = new Group();
  private readonly phone = new Group();
  private readonly shell: MeshPhysicalMaterial;
  private readonly lamp: MeshPhysicalMaterial;
  private readonly cord: BufferGeometry;
  private readonly sheath: MeshPhysicalMaterial;
  private readonly rings: Mesh<RingGeometry, MeshBasicMaterial>[] = [];
  private readonly light: Color;
  private readonly parts: BufferGeometry[] = [];
  private readonly low = new Vector3();
  private readonly high = new Vector3();

  constructor(
    eyes: Color,
    private readonly ear: Grip,
    private readonly off: Grip,
    /** Where the cord goes back into the golem. */
    private readonly socket: Vector3,
  ) {
    this.light = lightCore(eyes, 0.05);
    this.shell = new MeshPhysicalMaterial({
      color: eyes.clone().multiplyScalar(0.62),
      emissive: eyes,
      emissiveIntensity: 0.1,
      roughness: 0.26,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
    });
    this.sheath = new MeshPhysicalMaterial({
      color: eyes.clone().multiplyScalar(0.4),
      roughness: 0.4,
      clearcoat: 0.6,
    });
    this.lamp = new MeshPhysicalMaterial({
      color: eyes.clone().multiplyScalar(0.5),
      emissive: eyes,
      emissiveIntensity: 2,
      roughness: 0.2,
    });

    const handle = new TubeGeometry(
      new CatmullRomCurve3([
        new Vector3(0, long * 0.5, 0),
        new Vector3(0.17, long * 0.36, 0),
        new Vector3(0.24, 0, 0),
        new Vector3(0.17, -long * 0.36, 0),
        new Vector3(0, -long * 0.5, 0),
      ]),
      32,
      0.085,
      14,
    );
    handle.scale(1, 1, 1.25);
    this.add(handle, this.shell);
    const profile = [
      [0, 0.1],
      [0.12, 0.1],
      [0.17, 0.06],
      [0.2, -0.02],
      [0.2, -0.08],
      [0.17, -0.11],
      [0, -0.11],
    ].map(([x = 0, y = 0]) => new Vector2(x, y));
    for (const end of [1, -1]) {
      const cup = new LatheGeometry(profile, 28);
      cup.rotateZ(-Math.PI / 2);
      cup.rotateZ(end * 0.2);
      cup.translate(-0.01, end * long * 0.5, 0);
      this.add(cup, this.shell);
      const rim = new TorusGeometry(0.15, 0.022, 8, 32);
      rim.rotateY(Math.PI / 2);
      rim.rotateZ(end * 0.2);
      rim.translate(-0.115, end * (long * 0.5 - 0.022), 0);
      this.add(rim, this.lamp);
    }

    this.cord = coil();
    this.parts.push(this.cord);
    const wire = new Mesh(this.cord, this.sheath);
    wire.castShadow = true;
    wire.frustumCulled = false;
    const wave = new RingGeometry(0.94, 1, 40, 1, -0.95, 1.9);
    this.parts.push(wave);
    for (let order = 0; order < waves; order += 1) {
      const ring = new Mesh(wave, asLight(new MeshBasicMaterial({ color: this.light })));
      ring.frustumCulled = false;
      this.rings.push(ring);
      this.group.add(ring);
    }
    this.group.add(this.phone, wire);
    this.group.visible = false;
  }

  private add(geometry: BufferGeometry, material: MeshPhysicalMaterial): void {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.parts.push(geometry);
    this.phone.add(mesh);
  }

  /** The middle of the handle, where the hand goes. */
  grip(near: number, to: Vector3): Vector3 {
    return to.lerpVectors(this.off.at, this.ear.at, near);
  }

  update({ time, shown, near, ringing, sound, level }: HandsetBeat): void {
    this.group.visible = shown > 0.01;
    if (!this.group.visible) return;
    const { phone, ear, off } = this;
    const shake = ringing * Math.sin(time * 46) * 0.09 * (Math.sin(time * 5.2) > -0.2 ? 1 : 0);
    phone.position.lerpVectors(off.at, ear.at, near);
    phone.position.y += (1 - shown) * -0.5;
    phone.rotation.set(
      off.turn.x + (ear.turn.x - off.turn.x) * near,
      off.turn.y + (ear.turn.y - off.turn.y) * near,
      off.turn.z + (ear.turn.z - off.turn.z) * near + shake,
    );
    phone.scale.setScalar(Math.max(1e-3, shown * (1 + Math.sin(shown * Math.PI) * 0.25)));
    phone.updateMatrix();
    this.low.set(0.06, -long * 0.56, 0).applyMatrix4(phone.matrix);
    this.high.set(-0.1, long * 0.5, 0).applyMatrix4(phone.matrix);
    this.lamp.emissiveIntensity = 1.6 + level * 2.6 + ringing * (1.5 + Math.sin(time * 18) * 1.5);
    this.hang(shown, time);

    const leaves = sound > 0;
    const from = leaves ? this.low : this.high;
    this.rings.forEach((ring, order) => {
      const beat = (time * 0.75 + order / waves) % 1;
      const reach = leaves ? beat : 1 - beat;
      ring.position.copy(from).add(edge);
      ring.scale.setScalar(0.3 + reach * 0.8);
      ring.rotation.z = leaves ? -0.75 : 0.35;
      const seen = Math.sin(beat * Math.PI) * Math.abs(sound) * (0.35 + level * 0.65) * shown;
      ring.material.color.copy(this.light).multiplyScalar(seen * 1.5);
    });
  }

  /** The cord is short enough to be laid again at every frame. */
  private hang(shown: number, time: number): void {
    const { low, socket } = this;
    const middle = new Vector3()
      .addVectors(low, socket)
      .multiplyScalar(0.5)
      .add(new Vector3(0.16 + Math.sin(time * 1.1) * 0.02, -0.34, 0.16));
    const line = new QuadraticBezierCurve3(low, middle, socket);
    const places = this.cord.getAttribute('position') as BufferAttribute;
    const slopes = this.cord.getAttribute('normal') as BufferAttribute;
    const at = new Vector3();
    const ahead = new Vector3();
    const side = new Vector3();
    const over = new Vector3();
    const heart = new Vector3();
    const out = new Vector3();
    for (let step = 0; step <= along; step += 1) {
      const t = step / along;
      line.getPoint(t, at);
      line.getTangent(t, ahead);
      side.crossVectors(ahead, forward).normalize();
      over.crossVectors(side, ahead);
      const angle = t * turns * Math.PI * 2;
      const wide = 0.052 * Math.min(1, t * 9, (1 - t) * 9) * shown;
      out.copy(side).multiplyScalar(Math.cos(angle)).addScaledVector(over, Math.sin(angle));
      heart.copy(at).addScaledVector(out, wide);
      for (let corner = 0; corner < around; corner += 1) {
        const bend = (corner / around) * Math.PI * 2;
        const vertex = step * around + corner;
        const x = out.x * Math.cos(bend) + ahead.x * Math.sin(bend);
        const y = out.y * Math.cos(bend) + ahead.y * Math.sin(bend);
        const z = out.z * Math.cos(bend) + ahead.z * Math.sin(bend);
        slopes.setXYZ(vertex, x, y, z);
        const thick = 0.016 * shown;
        places.setXYZ(vertex, heart.x + x * thick, heart.y + y * thick, heart.z + z * thick);
      }
    }
    places.needsUpdate = true;
    slopes.needsUpdate = true;
  }

  dispose(): void {
    this.parts.forEach((part) => part.dispose());
    this.rings.forEach((ring) => ring.material.dispose());
    [this.shell, this.lamp, this.sheath].forEach((material) => material.dispose());
  }
}

const forward = new Vector3(0, 0, 1);
/** The sound is drawn in front of the handset, or the stones would hide it. */
const edge = new Vector3(0.04, 0, 0.3);

function coil(): BufferGeometry {
  const geometry = new BufferGeometry();
  const count = (along + 1) * around;
  for (const name of ['position', 'normal']) {
    const values = new BufferAttribute(new Float32Array(count * 3), 3);
    values.setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, values);
  }
  const index: number[] = [];
  for (let step = 0; step < along; step += 1) {
    for (let corner = 0; corner < around; corner += 1) {
      const next = (corner + 1) % around;
      const a = step * around + corner;
      const b = step * around + next;
      index.push(a, b, a + around, b, b + around, a + around);
    }
  }
  geometry.setIndex(index);
  return geometry;
}
