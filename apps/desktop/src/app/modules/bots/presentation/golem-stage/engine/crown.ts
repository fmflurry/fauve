import type { SproutKind } from '@fauve/shared';
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Triangle,
  TubeGeometry,
  Vector2,
  Vector3,
  type Material,
  type Texture,
} from 'three';
import { asLight } from './palette';
import { jittered, seededRandom, type Random } from './stones';

type Leaf = {
  readonly long: number;
  readonly wide: number;
  readonly curl: number;
  readonly notch?: number;
};

/** A blade that droops along its length and folds along its rib. */
function leafGeometry({ long, wide, curl, notch = 0 }: Leaf): BufferGeometry {
  const along = 22;
  const across = 10;
  const position: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  for (let row = 0; row <= along; row += 1) {
    const t = row / along;
    const width = wide * Math.sin(Math.PI * Math.min(1, t ** 0.72)) ** 0.85 * (1 - 0.15 * t);
    const droop = curl * t * t;
    for (let column = 0; column <= across; column += 1) {
      const s = (column / across) * 2 - 1;
      const tip = notch > 0 ? notch * (1 - Math.abs(s)) * t ** 6 : 0;
      const forward = long * (t - tip) * (1 - 0.18 * droop);
      const fold = Math.abs(s) ** 1.5 * width * 0.42;
      const vein = Math.sin((t * 9 - Math.abs(s) * 2.2) * Math.PI) * 0.006 * (1 - t);
      position.push(s * width, fold - droop * long * 0.5 + vein, forward);
      const shade = 0.66 + 0.42 * Math.abs(s) + (Math.abs(s) < 0.08 ? 0.3 : 0) + 0.16 * t;
      color.push(shade * 0.96, shade, shade * 0.8);
      if (row < along && column < across) {
        const at = row * (across + 1) + column;
        index.push(at, at + 1, at + across + 1, at + 1, at + across + 2, at + across + 1);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(color), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function greenery(moss: Color): MeshPhysicalMaterial {
  const lively = moss.clone().offsetHSL(0.005, 0.16, 0.13);
  return new MeshPhysicalMaterial({
    color: lively,
    vertexColors: true,
    side: DoubleSide,
    roughness: 0.46,
    sheen: 0.4,
    sheenColor: lively.clone().offsetHSL(0, 0, 0.2),
    emissive: lively,
    emissiveIntensity: 0.16,
  });
}

function stem(points: readonly Vector3[], thick: number, material: Material): Mesh {
  return new Mesh(new TubeGeometry(new CatmullRomCurve3([...points]), 14, thick, 7), material);
}

function glowing(eyes: Color, strength: number): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color: eyes.clone().multiplyScalar(0.55),
    emissive: eyes,
    emissiveIntensity: strength,
    roughness: 0.12,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
}

export function halo(texture: Texture, color: Color, size: number, strength: number): Sprite {
  const sprite = new Sprite(
    asLight(new SpriteMaterial({ map: texture, color: color.clone().multiplyScalar(strength) })),
  );
  sprite.scale.setScalar(size);
  return sprite;
}

export type CrownColors = { readonly moss: Color; readonly eyes: Color };

/** What grows on the golem's head, rooted at the origin. */
export function crown(kind: SproutKind, colors: CrownColors, glow: Texture, seed: number): Group {
  const root = new Group();
  const random = seededRandom(seed + 311);
  const green = greenery(colors.moss);
  switch (kind) {
    case 'leaf':
      leaves(root, green, random);
      break;
    case 'clover':
      clover(root, green, random);
      break;
    case 'mushroom':
      mushrooms(root);
      break;
    case 'crystal':
      crystals(root, colors.eyes, glow, random);
      break;
    case 'flower':
      flower(root, green, colors.eyes, glow);
      break;
  }
  root.traverse((part) => {
    if (part instanceof Mesh) {
      part.castShadow = true;
      part.receiveShadow = true;
    }
  });
  return root;
}

function leaves(root: Group, green: Material, random: Random): void {
  const plan: readonly (readonly [number, number, number, number])[] = [
    [-1.7, 0.5, 0.62, 0.34],
    [0.75, 0.98, 0.56, 0.14],
    [-2.6, 0.02, 0.46, 0.5],
    [1.9, 0.3, 0.34, 0.42],
  ];
  root.add(
    stem(
      [new Vector3(0, -0.08, 0), new Vector3(0.015, 0.05, 0), new Vector3(0, 0.15, 0)],
      0.02,
      green,
    ),
  );
  for (const [turn, rise, long, curl] of plan) {
    const leaf = new Mesh(leafGeometry({ long, wide: long * 0.34, curl }), green);
    leaf.position.y = 0.13;
    leaf.rotation.set(-rise, turn + (random() - 0.5) * 0.2, 0, 'YXZ');
    root.add(leaf);
  }
}

function clover(root: Group, green: Material, random: Random): void {
  for (const [sprig, tall, aside] of [
    [0, 0.42, 0],
    [1, 0.27, -0.22],
    [2, 0.2, 0.2],
  ] as const) {
    const lean = new Vector3((random() - 0.5) * 0.1 + aside, tall, (random() - 0.5) * 0.12 + 0.04);
    root.add(
      stem(
        [new Vector3(0, -0.06, 0), lean.clone().multiply(new Vector3(0.3, 0.6, 0.3)), lean],
        0.013,
        green,
      ),
    );
    const size = 0.21 - sprig * 0.035;
    const count = sprig === 0 ? 4 : 3;
    for (let blade = 0; blade < count; blade += 1) {
      const leaf = new Mesh(
        leafGeometry({ long: size, wide: size * 0.52, curl: 0.12, notch: 0.3 }),
        green,
      );
      leaf.position.copy(lean);
      leaf.rotation.set(-0.42, (blade / count) * Math.PI * 2 + sprig, 0, 'YXZ');
      root.add(leaf);
    }
  }
}

function mushrooms(root: Group): void {
  const flesh = new MeshStandardMaterial({ color: '#efe0c6', roughness: 0.8 });
  const cap = new MeshPhysicalMaterial({
    color: '#c8352d',
    roughness: 0.32,
    clearcoat: 0.5,
    clearcoatRoughness: 0.3,
  });
  const spot = new MeshStandardMaterial({ color: '#fff3e2', roughness: 0.75 });
  const grow = (at: Vector3, size: number, lean: number): void => {
    const one = new Group();
    const foot = [0.055, 0.045, 0.04, 0.045, 0.05].map((r, i) => new Vector2(r, i * 0.07 - 0.05));
    one.add(new Mesh(new LatheGeometry(foot, 20), flesh));
    const dome: Vector2[] = [];
    for (let step = 0; step <= 14; step += 1) {
      const a = (step / 14) * Math.PI * 0.5;
      dome.push(new Vector2(Math.sin(a) * 0.2, 0.22 + Math.cos(a) * 0.15));
    }
    dome.push(new Vector2(0.185, 0.2), new Vector2(0.1, 0.225), new Vector2(0.03, 0.23));
    one.add(new Mesh(new LatheGeometry(dome, 32), cap));
    const spots: readonly (readonly [number, number, number])[] = [
      [0.3, 0.2, 0.034],
      [0.75, 1.4, 0.028],
      [0.8, 2.7, 0.036],
      [0.7, 4.0, 0.026],
      [0.85, 5.2, 0.032],
      [1.15, 0.7, 0.022],
      [1.2, 3.4, 0.024],
    ];
    for (const [a, turn, r] of spots) {
      const dot = new Mesh(new SphereGeometry(r, 12, 8), spot);
      const out = new Vector3(
        Math.sin(a) * Math.cos(turn) * 0.2,
        0.22 + Math.cos(a) * 0.15,
        Math.sin(a) * Math.sin(turn) * 0.2,
      );
      dot.position.copy(out);
      dot.scale.set(1, 0.4, 1);
      dot.quaternion.setFromUnitVectors(
        new Vector3(0, 1, 0),
        new Vector3(
          (Math.sin(a) * Math.cos(turn)) / 0.2,
          Math.cos(a) / 0.15,
          (Math.sin(a) * Math.sin(turn)) / 0.2,
        ).normalize(),
      );
      one.add(dot);
    }
    one.position.copy(at);
    one.scale.setScalar(size);
    one.rotation.z = lean;
    root.add(one);
  };
  grow(new Vector3(0, 0, 0), 1.25, 0.1);
  grow(new Vector3(0.24, -0.04, 0.08), 0.72, -0.32);
  grow(new Vector3(-0.17, -0.03, 0.14), 0.5, 0.4);
}

function crystals(root: Group, eyes: Color, glow: Texture, random: Random): void {
  const material = glowing(eyes, 0.75);
  const plan: readonly (readonly [number, number, number, number])[] = [
    [0, 0.52, 0.085, 0.06],
    [-0.13, 0.32, 0.062, 0.42],
    [0.14, 0.36, 0.066, -0.36],
    [0.05, 0.22, 0.05, -0.75],
    [-0.05, 0.2, 0.045, 0.8],
  ];
  for (const [x, tall, wide, lean] of plan) {
    const shard = new Group();
    const body = new CylinderGeometry(wide, wide * 0.72, tall * 0.7, 6, 1).toNonIndexed();
    const tip = new ConeGeometry(wide, tall * 0.3, 6, 1).toNonIndexed();
    body.translate(0, tall * 0.35, 0);
    tip.translate(0, tall * 0.85, 0);
    body.computeVertexNormals();
    tip.computeVertexNormals();
    shard.add(new Mesh(body, material), new Mesh(tip, material));
    shard.position.set(x, -0.06, (random() - 0.5) * 0.14);
    shard.rotation.set((random() - 0.5) * 0.3, random() * 3, lean, 'ZXY');
    root.add(shard);
  }
  const light = halo(glow, eyes, 1.1, 0.34);
  light.position.y = 0.26;
  root.add(light);
}

function flower(root: Group, green: Material, eyes: Color, glow: Texture): void {
  const top = new Vector3(0.05, 0.42, 0.06);
  root.add(stem([new Vector3(0, -0.06, 0), new Vector3(-0.03, 0.2, 0.02), top], 0.016, green));
  for (const [turn, long] of [
    [-1.7, 0.3],
    [1.4, 0.26],
  ] as const) {
    const leaf = new Mesh(leafGeometry({ long, wide: long * 0.26, curl: 0.4 }), green);
    leaf.position.set(-0.01, 0.06, 0.01);
    leaf.rotation.set(-0.45, turn, 0, 'YXZ');
    root.add(leaf);
  }
  const bloom = new Group();
  bloom.position.copy(top);
  bloom.rotation.set(0.85, 0, -0.12);
  const petal = new MeshPhysicalMaterial({
    color: eyes.clone().lerp(new Color('#ffffff'), 0.35),
    emissive: eyes,
    emissiveIntensity: 0.32,
    side: DoubleSide,
    roughness: 0.5,
    sheen: 0.5,
  });
  for (let ring = 0; ring < 2; ring += 1) {
    const count = ring === 0 ? 7 : 5;
    for (let index = 0; index < count; index += 1) {
      const long = ring === 0 ? 0.2 : 0.13;
      const leaf = new Mesh(
        leafGeometry({ long, wide: long * 0.42, curl: ring === 0 ? 0.3 : -0.4 }),
        petal,
      );
      leaf.rotation.set(
        ring === 0 ? -0.2 : -0.75,
        ((index + ring * 0.5) / count) * Math.PI * 2,
        0,
        'YXZ',
      );
      bloom.add(leaf);
    }
  }
  const heart = new Mesh(
    new SphereGeometry(0.05, 16, 12),
    new MeshStandardMaterial({
      color: '#ffe9a8',
      emissive: '#ffd76a',
      emissiveIntensity: 0.9,
      roughness: 0.6,
    }),
  );
  heart.position.y = 0.025;
  heart.scale.y = 0.7;
  bloom.add(heart);
  root.add(bloom);
  const light = halo(glow, eyes, 0.9, 0.2);
  light.position.copy(top);
  root.add(light);
}

/** Tufts of moss around the crown, one small ball at a time. */
export function mossTufts(
  geometry: BufferGeometry,
  depth: (point: Vector3) => number,
  around: readonly { readonly at: Vector3; readonly reach: number; readonly count: number }[],
  moss: Color,
  seed: number,
): InstancedMesh {
  const random = seededRandom(seed + 97);
  const total = around.reduce((sum, patch) => sum + patch.count, 0);
  const material = new MeshStandardMaterial({ color: '#ffffff', roughness: 1 });
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 0), material, total);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const corners = geometry.getIndex()?.array ?? [];
  const patchwork = new Triangle();
  const point = new Vector3();
  const out = new Vector3();
  const share = new Vector3();
  const matrix = new Matrix4();
  const turn = new Quaternion();
  const scale = new Vector3();
  const color = new Color();
  let placed = 0;
  for (const patch of around) {
    // The triangles of the patch, with the area up to each one: a large one gets more moss.
    const near: { readonly at: number; readonly upTo: number }[] = [];
    let area = 0;
    for (let at = 0; at < corners.length; at += 3) {
      patchwork.setFromAttributeAndIndices(
        position,
        corners[at] ?? 0,
        corners[at + 1] ?? 0,
        corners[at + 2] ?? 0,
      );
      patchwork.getMidpoint(point);
      if (point.distanceTo(patch.at) > patch.reach * 1.2 || depth(point) > 0.6) continue;
      area += patchwork.getArea();
      near.push({ at, upTo: area });
    }
    const full = placed + patch.count;
    // Many places are passed over: the rim of a patch is thin, and nothing grows deep in a seam.
    for (let tries = 0; tries < patch.count * 4 && placed < full && near.length > 0; tries += 1) {
      const { at } = seek(near, random() * area);
      const u = random();
      const v = random();
      share.set(u + v > 1 ? 1 - u : u, u + v > 1 ? 1 - v : v, 0);
      share.z = 1 - share.x - share.y;
      point.set(0, 0, 0);
      out.set(0, 0, 0);
      for (let corner = 0; corner < 3; corner += 1) {
        const vertex = corners[at + corner] ?? 0;
        const part = share.getComponent(corner);
        point.addScaledVector(scale.fromBufferAttribute(position, vertex), part);
        out.addScaledVector(scale.fromBufferAttribute(normal, vertex), part);
      }
      const far = point.distanceTo(patch.at) / patch.reach;
      if (far > 1 || depth(point) > 0.45 || random() < far * far * 0.8) {
        continue;
      }
      out.normalize();
      const mound = (1 - far * far) * 0.085;
      const size = (0.021 - 0.008 * far) * (0.6 + random() * 0.8);
      point.addScaledVector(out, mound * random() ** 0.6);
      turn.setFromUnitVectors(new Vector3(0, 1, 0), jittered(out, 0.7, random));
      scale.set(size * 0.62, size * (1.1 + random() * 0.9), size * 0.62);
      matrix.compose(point, turn, scale);
      mesh.setMatrixAt(placed, matrix);
      color.copy(moss).offsetHSL((random() - 0.5) * 0.06, 0.02, (random() - 0.6) * 0.2);
      mesh.setColorAt(placed, color);
      placed += 1;
    }
  }
  mesh.count = placed;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** The first entry that reaches `goal`, in a list that grows. */
function seek<T extends { readonly upTo: number }>(list: readonly T[], goal: number): T {
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((list[middle]?.upTo ?? 0) < goal) low = middle + 1;
    else high = middle;
  }
  return list[low] as T;
}
