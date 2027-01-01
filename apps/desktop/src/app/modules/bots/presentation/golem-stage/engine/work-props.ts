import {
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { WorkProp } from '../../../core/rules/companion-activity';
import type { Anatomy } from './anatomy';
import { poses, type Pose } from './moods';
import { lightCore } from './palette';

export function workPose(prop: WorkProp, time: number): Pose {
  const base: Pose = {
    ...poses.working,
    face: 'open',
    follow: 0,
    armSwing: 0,
    bob: 0.016,
    ring: 0.65,
  };
  switch (prop) {
    case 'laptop':
      return {
        ...base,
        lift: 0.075,
        lean: 0.045,
        turn: -0.43 + 0.05 * Math.sin(time * 1.6),
        tilt: 0.025 * Math.sin(time * 2.3),
        gazeX: 0.065 * Math.sin(time * 3.2),
        gazeY: -0.087,
        pace: 2.7,
      };
    case 'hourglass':
      return {
        ...base,
        tilt: -0.035 + 0.018 * Math.sin(1.6 * time),
        turn: 0.1,
        gazeX: 0.11,
        gazeY: 0.04 + 0.018 * Math.sin(1.6 * time),
        pace: 1.6,
      };
    case 'search':
      return {
        ...base,
        lean: -0.025,
        turn: -0.08 + Math.sin(2.4 * time) * 0.112,
        tilt: 0.064 + Math.sin(1.7 * time) * 0.075,
        gazeX: 0.03 + Math.sin(2.4 * time) * 0.06,
        gazeY: 0.01,
        pace: 2.9,
      };
    case 'read':
      return {
        ...base,
        lean: 0.115,
        tilt: -0.05,
        gazeY: -0.055,
        gazeX: -0.094 * Math.cos(5.1 * time),
        turn: 0.12 * Math.sin(2 * time),
        pace: 1.75,
      };
    case 'write':
      return {
        ...base,
        lean: 0.09,
        tilt: -0.1,
        turn: 0.17,
        armSwing: 0.07,
        pace: 3.3,
        gazeY: -0.045,
        gazeX: 0.091,
      };
  }
}

export class WorkProps {
  static readonly gripLift = 0.27;
  readonly group = new Group();
  readonly right = new Vector3();
  readonly left = new Vector3();
  private readonly tools;
  private readonly leaf: Group;
  private readonly pour;
  private readonly palmHeight: number;
  private held: WorkProp | null = null;
  private since = 0;
  shown = 0;

  constructor(
    private readonly plan: Anatomy,
    eyes: Color,
    hand: BufferGeometry,
  ) {
    const { tools, leaf, pour } = makeTools(this.group, eyes);
    this.tools = tools;
    this.leaf = leaf;
    this.pour = pour;
    if (!hand.boundingBox) hand.computeBoundingBox();
    this.palmHeight = WorkProps.gripLift + (hand.boundingBox?.max.y ?? 0.3);
  }

  update(action: WorkProp | null, time: number, step: number): void {
    if (action !== this.held) {
      this.shown = 0;
      this.held = action;
      this.since = time;
    }
    const { search, read, write, hourglass, laptop } = this.tools;
    laptop.visible = action === 'laptop';
    hourglass.visible = action === 'hourglass';
    search.visible = action === 'search';
    read.visible = action === 'read';
    write.visible = action === 'write';
    if (!action) return;
    this.shown = Math.min(1, this.shown + step);
    this.tools[action].scale.setScalar(Math.max(0.001, this.shown));
    const { shell, visor } = this.plan;
    const depth = shell.size.z;
    switch (action) {
      case 'laptop': {
        const y = 0.3 - this.plan.standing;
        const tap = 0.068 * Math.sin(time * 13);
        laptop.position.set(0, y, depth + 0.25);
        this.left.set(-0.67, y + 0.35 + tap, depth + 0.18);
        this.right.set(0.67, y + 0.35 - tap, depth + 0.18);
        break;
      }
      case 'hourglass': {
        const elapsed = time - this.since;
        const x = shell.size.x + 0.2;
        const y = visor.center.y - 0.49 + 0.02 * Math.sin(time * 1.6);
        this.right.set(x, y, depth + 0.06);
        const swing = this.pour(elapsed);
        // Clear the highest facet of this hand even when a corner of the rim swings past.
        const hover = 0.59 + 0.032 * Math.sin(elapsed * 2);
        hourglass.position.set(x + 0.1 * swing, y + this.palmHeight + hover, depth + 0.14);
        hourglass.scale.multiplyScalar(0.82);
        break;
      }
      case 'search': {
        const x = 0.62 * visor.width + 0.074 * Math.sin(2.4 * time);
        const y = visor.center.y + 0.07 + 0.054 * Math.sin(time * 3.1);
        search.position.set(x + 0.81 * (1 - this.shown), y - 0.62 * (1 - this.shown), depth + 0.1);
        search.rotation.set(0.04, 0.04 * Math.sin(time * 2.7), -0.033 * Math.cos(time * 2.7));
        this.right.set(x + 0.811, y - 0.689, depth + 0.05);
        break;
      }
      case 'read': {
        const y = visor.center.y - 0.64;
        read.position.set(0, y - (1 - this.shown) * 0.38, depth + 0.25);
        read.rotation.set(0.24, 0.07 * Math.cos(time * 2.6), 0.04 * Math.sin(time * 2.4));
        this.leaf.rotation.y = 0.33 + 2.48 * (0.5 + 0.5 * Math.tanh(Math.sin(time * 2.45) * 4));
        this.right.set(0.914, y, depth - 0.06);
        this.left.set(-0.914, y, depth - 0.06);
        break;
      }
      case 'write': {
        write.rotation.set(-0.2, 0.06, -0.57 + Math.sin(time * 11) * 0.047);
        const x = shell.size.x - 0.033 + Math.sin(4.6 * time) * 0.184;
        const y = -0.015 + Math.sin(time * 13) * 0.075;
        write.position.set(x, y, depth + 0.3);
        this.right.set(x + 0.053, y - 0.158, depth + 0.084);
        break;
      }
    }
  }

  dispose(): void {
    const resources = new Set<BufferGeometry | Material>();
    this.group.traverse((part) => {
      if (part instanceof InstancedMesh) part.dispose();
      if (part instanceof Mesh) {
        resources.add(part.geometry);
        resources.add(part.material);
      }
    });
    resources.forEach((resource) => resource.dispose());
  }
}

function mesh(parent: Group, geo: BufferGeometry, surface: Material, x = 0, y = 0, z = 0) {
  const child = new Mesh(geo, surface);
  child.position.set(x, y, z);
  parent.add(child);
  return child;
}
function group(parent: Group, x = 0, y = 0, z = 0) {
  const g = new Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}
function box(
  parent: Group,
  surface: Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  r = 0.012,
) {
  return mesh(parent, new RoundedBoxGeometry(w, h, d, 2, r), surface, x, y, z);
}
function rod(
  parent: Group,
  surface: Material,
  u: number,
  l: number,
  h: number,
  y: number,
  segments = 32,
) {
  return mesh(parent, new CylinderGeometry(u, l, h, segments), surface, 0, y, 0);
}

function makeTools(root: Group, eyes: Color) {
  const mat = (color: number, metalness = 0.1, roughness = 0.54) =>
    new MeshStandardMaterial({ color, metalness, roughness });
  const brass = mat(0xffc369, 0.72, 0.24),
    dark = mat(0x263336, 0.45, 0.32),
    leather = mat(0x733c22, 0, 0.68);
  const shine = new MeshBasicMaterial({ color: lightCore(eyes, 0.56), toneMapped: false });
  const lit = new MeshBasicMaterial({ color: eyes, toneMapped: false });
  const pages = mat(0xffefc6, 0, 0.86),
    cover = mat(0x187564, 0.18, 0.46);
  function lens() {
    const g = group(root);
    const ring = (surface: Material, r: number, t: number, z = 0, arc = 2 * Math.PI) =>
      mesh(g, new TorusGeometry(r, t, 16, 96, arc), surface, 0, 0, z);
    ring(dark, 0.413, 0.056);
    ring(brass, 0.443, 0.026, 0.034);
    ring(brass, 0.374, 0.019, 0.035);
    ring(lit, 0.393, 0.009, 0.054);
    const glass = mesh(
      g,
      new SphereGeometry(1, 64, 32),
      new MeshStandardMaterial({
        color: 0x81edeb,
        metalness: 0.25,
        roughness: 0.08,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }),
    );
    glass.scale.set(0.39, 0.39, 0.09);
    ring(shine, 0.321, 0.015, 0.066, 0.79).rotation.z = 1.85;
    ring(shine, 0.321, 0.013, 0.066, 0.1).rotation.z = 2.76;
    ring(lit, 0.336, 0.007, 0.06, 0.5).rotation.z = -1.05;
    const handle = group(g);
    handle.rotation.z = 0.87;
    rod(handle, brass, 0.077, 0.055, 0.19, -0.52);
    rod(handle, leather, 0.073, 0.105, 0.69, -0.94, 14);
    for (const [h, r] of [
      [-0.62, 0.088],
      [-0.7, 0.084],
      [-1.21, 0.109],
      [-1.29, 0.116],
    ])
      rod(handle, brass, r, r, 0.045, h);
    rod(handle, lit, 0.111, 0.111, 0.02, -1.25);
    rod(handle, dark, 0.097, 0.068, 0.075, -1.342);
    return g;
  }
  function journal() {
    const g = group(root);

    for (const side of [-1, 1]) {
      const panel = group(g);
      panel.rotation.y = 0.33 * side;
      box(panel, cover, 0.766, 0.728, 0.084, side * 0.389, 0, 0, 0.028);
      box(panel, pages, 0.71, 0.66, 0.098, side * 0.36, 0.012, -0.082, 0.014);
      box(panel, brass, 0.025, 0.711, 0.024, side * 0.117, 0, 0.043);
      for (const sy of [-1, 1]) {
        box(panel, brass, 0.125, 0.11, 0.105, side * 0.713, 0.312 * sy, 0.0);
        box(panel, brass, 0.645, 0.009, 0.012, side * 0.39, 0.31 * sy, 0.043, 0.004);
      }
      const gem = box(panel, brass, 0.19, 0.19, 0.015, side * 0.437, 0, 0.047, 0.006);
      gem.rotation.z = Math.PI / 4;
      const inset = box(panel, cover, 0.148, 0.148, 0.018, side * 0.437, 0, 0.053, 0.005);
      inset.rotation.z = Math.PI / 4;
      const sigil = box(panel, lit, 0.062, 0.062, 0.01, side * 0.437, 0, 0.066, 0.004);
      sigil.rotation.z = Math.PI / 4;
    }
    rod(g, cover, 0.079, 0.079, 0.727, 0);
    for (const h of [-0.29, -0.23, 0.23, 0.29]) rod(g, brass, 0.083, 0.083, 0.028, h);
    const leaf = group(g, 0.0, 0.0, -0.116);
    box(leaf, pages, 0.705, 0.669, 0.014, 0.353, 0.009, 0, 0.006);
    return { g, leaf };
  }
  function hourglass() {
    const g = group(root);
    const glass = new MeshStandardMaterial({
      color: 0xcaffff,
      transparent: true,
      opacity: 0.24,
      roughness: 0.12,
      depthWrite: false,
    });
    const sand = new MeshBasicMaterial({ color: 0xffc763, toneMapped: false });
    const stream = rod(g, sand, 0.009, 0.009, 0.39, 0, 8);
    function bulb(side: number) {
      const bell = group(g);
      bell.rotation.z = side === 1 ? 0 : Math.PI;
      rod(bell, brass, 0.31, 0.3, 0.075, 0.426);
      rod(bell, dark, 0.286, 0.286, 0.03, 0.48);
      rod(bell, lit, 0.309, 0.309, 0.014, 0.429);
      rod(bell, glass, 0.254, 0.037, 0.39, 0.195);
      rod(g, brass, 0.026, 0.026, 0.82, 0, 10).position.x = 0.272 * side;
      return rod(bell, sand, 0.2, 0.015, 0.32, 0.16);
    }
    const top = bulb(1);
    const bottom = bulb(-1);
    const drainSeconds = 4.2;
    const cycleSeconds = drainSeconds + 0.8;
    // Let the sand run before the first flip, regardless of how long the scene has been open.
    function pour(elapsed: number) {
      const turn = Math.floor(elapsed / cycleSeconds);
      const phase = elapsed % cycleSeconds;
      const flow = Math.min(1, phase / drainSeconds);
      const flip = MathUtils.smoothstep(phase, drainSeconds, cycleSeconds);
      g.rotation.z = Math.PI * (turn + flip) + 0.035;
      const upper = turn % 2 ? bottom : top;
      const lower = turn % 2 ? top : bottom;
      // The volume of each cone varies with the cube of its scale.
      const remaining = Math.cbrt(1 - flow);
      const filled = Math.cbrt(flow);
      upper.scale.setScalar(remaining);
      upper.position.y = 0.16 * remaining;
      lower.scale.setScalar(filled);
      lower.position.y = 0.39 - 0.16 * filled - 0.07 * flip;
      stream.visible = flow < 1;
      stream.position.y = turn % 2 ? 0.195 : -0.195;
      // Move the wide rim away from the face while the glass is horizontal.
      return Math.sin(Math.PI * flip);
    }
    return { g, pour };
  }
  function laptop() {
    const base = group(root);
    const enamel = mat(0x303d6b, 0.32, 0.36);
    box(base, dark, 1.68, 0.092, 0.76, 0, 0, 0, 0.045);
    box(base, brass, 1.67, 0.026, 0.75, 0, 0.026, 0);
    const keys = new InstancedMesh(new RoundedBoxGeometry(0.115, 0.045, 0.1, 1, 0.012), enamel, 44);
    const key = new Matrix4();
    for (let i = 0; i < keys.count; i++) {
      keys.setMatrixAt(
        i,
        key.makeTranslation(((i % 11) - 5) * 0.14, 0.055, Math.floor(i / 11) * 0.13 - 0.14),
      );
    }
    base.add(keys);
    const lid = group(base, 0, 0.048, 0.34);
    lid.scale.set(0.86, 0.86, 1);
    lid.rotation.x = 0.24;
    box(lid, brass, 1.48, 0.76, 0.09, 0, 0.38, 0, 0.045);
    box(lid, enamel, 1.45, 0.73, 0.085, 0, 0.38, 0.015, 0.04);
    box(lid, dark, 1.42, 0.7, 0.03, 0, 0.38, -0.042);
    box(lid, lit, 1.34, 0.62, 0.012, 0, 0.38, -0.057);
    const pad = new SphereGeometry(1, 16, 10);
    mesh(lid, pad, shine, 0, 0.34, 0.057).scale.set(0.116, 0.083, 0.016);
    for (const side of [-1, 1]) {
      mesh(lid, pad, lit, side * 0.14, 0.425, 0.057).scale.set(0.042, 0.053, 0.014);
      mesh(lid, pad, lit, side * 0.054, 0.48, 0.057).scale.set(0.043, 0.061, 0.014);
      box(base, brass, 0.22, 0.065, 0.064, side * 0.49, 0.056, 0.376);
    }
    return base;
  }
  function pencil() {
    const g = group(root);
    rod(g, mat(0xff993a), 0.086, 0.086, 1.1, 0.0, 8);
    rod(g, brass, 0.091, 0.09, 0.13, 0.55);
    rod(g, mat(0xf48578), 0.083, 0.084, 0.144, 0.67);
    rod(g, brass, 0.096, 0.096, 0.017, 0.599);
    rod(g, brass, 0.096, 0.096, 0.017, 0.511);
    rod(g, pages, 0.086, 0.016, 0.205, -0.648, 8);
    rod(g, dark, 0.034, 0.002, 0.091, -0.753, 8);
    return g;
  }

  const { g: read, leaf } = journal();
  const { g: glass, pour } = hourglass();
  return {
    tools: { search: lens(), read, write: pencil(), hourglass: glass, laptop: laptop() },
    leaf,
    pour,
  };
}
