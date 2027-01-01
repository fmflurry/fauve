import { defaultSculpt, type MascotAppearance } from '@fauve/shared';
import {
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CustomBlending,
  DirectionalLight,
  Group,
  HemisphereLight,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Raycaster,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Sprite,
  Texture,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  type InstancedMesh,
  type IUniform,
  type Material,
  type MeshStandardMaterial,
  type WebGLRenderTarget,
} from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { anatomy, type Anatomy } from './anatomy';
import { crown, halo, mossTufts } from './crown';
import { createFeline } from './feline';
import { embers } from './embers';
import { grades, sharpness, type Grade, type Quality } from './grades';
import { HaloRing, type Spark } from './halo-ring';
import type { GolemMood } from '@/modules/bots/core/rules/companion';
import type { WorkProp } from '../../../core/rules/companion-activity';
import { WorkProps, workPose } from './work-props';
import { Handset } from './handset';
import { callPoses, easePose, poses, type Easing, type Face, type Pose } from './moods';
import { restChin, thinkingPose } from './thinker';
import { asLight, drawSigil, stoneRecipes } from './palette';
import { holdsOf, partUnder, type Hold } from './holds';
import { Play, type Part } from './play';
import { stoneDepthMaterial, stoneMaterial, type StoneUniforms } from './stone-material';
import { carve, cuts, FacetMap, type CutKind, type Stone } from './stones';
import {
  blend,
  expressions,
  visorMaterial,
  visorUniforms,
  writeStroke,
  type Expression,
  type VisorUniforms,
} from './visor';

export type SceneOptions = {
  readonly quality: Quality;
  /** A still for people who asked for less motion. */
  readonly calm: boolean;
};

type Limb = { readonly pivot: Group; readonly side: number; readonly geometry: BufferGeometry };

type Body = {
  readonly feline: ReturnType<typeof createFeline> | null;
  readonly root: Group;
  /** The golem without its lights: what turns in the hands of the owner. */
  readonly figure: Group;
  readonly torso: Group;
  readonly legs: readonly Mesh[];
  readonly holds: readonly Hold[];
  readonly arms: { readonly left: Limb; readonly right: Limb };
  readonly crown: Group;
  readonly moss: InstancedMesh;
  readonly mask: Mesh;
  readonly ember: Sprite;
  readonly plan: Anatomy;
  readonly stone: StoneUniforms;
  readonly visor: VisorUniforms;
  readonly ring: HaloRing;
  readonly handset: Handset;
  readonly warmth: IUniform<number>;
  readonly chest: PointLight;
  readonly dispose: () => void;
};

type Mold = {
  readonly key: string;
  readonly plan: Anatomy;
  readonly facets: FacetMap;
  readonly carved: BufferGeometry[];
};

export class GolemScene {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(27, 1, 0.5, 160);
  private readonly renderer: WebGLRenderer;
  private readonly environment: WebGLRenderTarget;
  private readonly glow: Texture;
  private readonly stand = new Group();
  /** All that is not the golem: the floor, its shadow and its light. */
  private readonly ground = new Group();
  private readonly floor: Reflector;
  private readonly pool: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly under: PointLight;
  /** The shadow under the golem, lighter when it is off the ground. */
  private readonly shade: MeshBasicMaterial;
  /** What the scene made once and gives back when it goes. */
  private readonly kept: { dispose(): void }[] = [];
  private readonly time = { value: 0 };
  private body: Body | null = null;
  private wide = 1;
  private look: MascotAppearance | null = null;
  private mold: Mold | null = null;
  private mood: GolemMood = 'idle';
  private prop: WorkProp | null = null;
  private tools: WorkProps | null = null;
  private pose: Easing = poses.idle;
  private face: Expression = expressions.open('round');
  private pointer = new Vector2();
  private gaze = new Vector2();
  private voice = 0;
  private heard = 0;
  private build = 1;
  private building = false;
  private hop = 0;
  private onPhone = false;
  private phone = 0;
  private readonly grip = new Vector3();
  private delight = 0;
  private readonly play = new Play();
  private readonly ray = new Raycaster();
  private blink = 0;
  private nextBlink = 2.4;
  private sparks: readonly Spark[] = [];
  private ringShown = 1;
  private frame = { x: 0.5, y: 0.5, distance: 8.4 };
  private readonly grade: Grade;
  /** The picture has changed beyond the breath of the golem. */
  private stirred = true;
  private turn = 0;
  private mirrored = true;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly options: SceneOptions,
  ) {
    this.grade = grades[options.quality];
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'default',
      // Drawn by the processor alone, the scene would starve the page: the flat golem stands in.
      failIfMajorPerformanceCaveat: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.environment = studio(this.renderer);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.4;
    this.glow = softDot();

    const key = new DirectionalLight('#fff4ea', 3.1);
    key.position.set(-2.6, 5.2, 4.4);
    key.castShadow = true;
    key.shadow.mapSize.set(this.grade.shadow, this.grade.shadow);
    key.shadow.camera.left = -2.6;
    key.shadow.camera.right = 2.6;
    key.shadow.camera.top = 2.6;
    key.shadow.camera.bottom = -2.6;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 14;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 5;
    key.shadow.intensity = 0.82;
    const rim = new DirectionalLight('#a9a4ff', 1.5);
    rim.position.set(4.4, 2.6, -3.6);
    const back = new DirectionalLight('#ffb27a', 0.9);
    back.position.set(-4.2, 1.2, -3.2);
    this.scene.add(key, rim, back, new HemisphereLight('#cfd2ff', '#3a1f10', 0.35));

    this.under = new PointLight('#ff9a3c', 3, 6, 1.7);
    this.under.position.set(0.15, 0.14, 1.75);
    this.scene.add(this.under, this.stand);

    this.pool = new Mesh(
      new PlaneGeometry(1, 1),
      asLight(new MeshBasicMaterial({ map: this.glow })),
    );
    this.pool.rotation.x = -Math.PI / 2;
    this.pool.position.y = 0.006;
    this.pool.scale.set(7.5, 4.6, 1);
    const dark = darkDot();
    this.shade = new MeshBasicMaterial({ map: dark, transparent: true, depthWrite: false });
    const shadow = new Mesh(new PlaneGeometry(3.6, 2.2), this.shade);
    this.kept.push(this.pool.geometry, this.pool.material, shadow.geometry, this.shade);
    this.kept.push(dark, key.shadow);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.004;
    this.floor = wetFloor(this.grade.mirror);
    const mirror = this.floor.onBeforeRender;
    this.floor.onBeforeRender = (...at) => {
      if (this.mirrored) mirror.apply(this.floor, at);
    };
    this.ground.add(this.floor, shadow, this.pool);
    this.scene.add(this.ground);
    this.aim();
  }

  async setLook(look: MascotAppearance): Promise<void> {
    const before = this.look;
    if (before !== null && JSON.stringify(before) === JSON.stringify(look)) {
      return;
    }
    this.look = look;
    this.tools?.dispose();
    this.tools = null;
    const old = this.body;
    const mold = this.mold;
    this.body = this.sculpt(look);
    if (mold !== null && mold !== this.mold) {
      releaseMold(mold);
    }
    if (old !== null) {
      this.stand.remove(old.root);
      old.dispose();
      this.hop = 0.6;
    }
    this.stand.add(this.body.root);
    this.body.ring.setSparks(this.sparks);
    if (this.ringShown === 0) {
      this.body.ring.hide();
    }
    const eyes = new Color(look.eyes);
    this.under.color.copy(eyes);
    this.pool.material.color.copy(eyes).multiplyScalar(0.17);
    this.face = this.expression(poses[this.mood].face);
    this.aim();
    // Let the driver link a new set of shaders without blocking the next user interaction.
    if (!before || Boolean(before.species) !== Boolean(look.species)) {
      await this.renderer.compileAsync(this.scene, this.camera);
    }
  }

  setMood(mood: GolemMood, prop: WorkProp | null = null): void {
    this.prop = prop;
    this.mood = mood;
  }

  /** The golem takes the telephone, or puts it away. */
  setPhone(on: boolean): void {
    this.onPhone = on;
  }

  setPointer(x: number, y: number): void {
    this.pointer.set(x, y);
  }

  /** 0 to 1: how loud the golem speaks now. */
  setVoice(level: number): void {
    this.voice = Math.min(1, Math.max(0, level));
  }

  setSparks(sparks: readonly Spark[]): void {
    this.sparks = sparks;
    this.body?.ring.setSparks(sparks);
  }

  /** Where the middle of the golem stands on the canvas, 0 to 1 from its top left. */
  setFrame(x: number, y: number, distance: number): void {
    const { frame } = this;
    const off = Math.abs(x - frame.x) + Math.abs(y - frame.y) + Math.abs(distance - frame.distance);
    if (off < 1e-4) return;
    this.frame = { x, y, distance };
    this.aim();
  }

  /** The part of the golem at this place of the canvas, 0 to 1 from its top left. */
  partAt(x: number, y: number): Part | null {
    const { body, ray, camera } = this;
    if (body === null || !this.awake) return null;
    ray.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), camera);
    return partUnder(ray.ray, body.holds);
  }

  /** A hand comes close, or leaves. */
  notice(near: boolean): void {
    this.play.notice(near);
  }

  grab(): void {
    this.play.grab();
  }

  /** How far the hand has gone since `grab`, as a share of the height of the canvas. */
  drag(x: number, y: number): void {
    const tall = 2 * this.frame.distance * Math.tan((this.camera.fov * Math.PI) / 360);
    this.play.drag((x * tall) / (this.body?.plan.shell.size.x ?? 1), -y * tall);
  }

  release(): void {
    this.play.release();
  }

  touch(part: Part): void {
    if (this.play.touch(part, this.options.calm)) this.delight = 1.5;
  }

  /** From rubble to golem. */
  awaken(): void {
    this.scatter();
    if (this.options.calm) {
      this.build = 1;
      this.ringShown = 1;
      return;
    }
    this.building = true;
  }

  scatter(): void {
    this.build = 0;
    this.building = false;
    this.ringShown = 0;
    this.body?.ring.hide();
  }

  get awake(): boolean {
    return this.build >= 1;
  }

  /** In the air, about to land, or in the hands of the owner. */
  get leaping(): boolean {
    return this.hop > 0 || this.play.moving;
  }

  jobAnchors(): { id: string; x: number; y: number; behind: boolean }[] {
    const at = new Vector3();
    return (this.body?.ring.positions() ?? []).map((job) => {
      at.copy(job.at).project(this.camera);
      return { id: job.id, x: at.x * 0.5 + 0.5, y: 0.5 - at.y * 0.5, behind: job.at.z < 0 };
    });
  }

  /** The name of what draws the scene, a graphics card or the processor alone. */
  get drawnBy(): string {
    const gl = this.renderer.getContext();
    const names = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(names?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
  }

  resize(width: number, height: number, ratio: number): void {
    this.renderer.setPixelRatio(sharpness(this.grade, { width, height }, ratio));
    this.renderer.setSize(width, height, false);
    this.wide = width / Math.max(1, height);
    this.aim();
  }

  private aim(): void {
    this.stirred = true;
    const middle = (this.body?.plan.standing ?? 1.4) * 0.98;
    this.camera.position.set(0, middle + 0.5, this.frame.distance);
    this.camera.lookAt(0, middle, 0);
    // Moving the picture, not the camera, keeps the golem facing the owner wherever it stands.
    const wide = 1000 * this.wide;
    const side = (0.5 - this.frame.x) * wide;
    const up = (0.5 - this.frame.y) * 1000;
    this.camera.setViewOffset(wide, 1000, side, up, wide, 1000);
    this.camera.updateProjectionMatrix();
  }

  /**
   * At rest the golem moves so little from one picture to the next that its shadow and its
   * reflection are drawn in turns. A leap is no rest: the golem would be darkened by its old shadow.
   */
  render(delta: number, resting = false): void {
    const step = Math.min(delta, 0.1);
    this.advance(this.options.calm ? 0 : step, step);
    const both = !resting || this.stirred || this.leaping;
    this.turn = 1 - this.turn;
    this.renderer.shadowMap.needsUpdate = both || this.turn === 0;
    this.mirrored = both || this.turn === 1;
    this.stirred = false;
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * A small picture of the golem alone, for the places that have no stage. Taken on this canvas,
   * between two frames: a scene of its own would carve the stones again and hold the page.
   */
  portrait(size = 192): string | null {
    if (this.body === null || !this.awake) return null;
    const picture = this.take(this.body, size);
    this.render(0);
    return picture;
  }

  /** The same for another golem, in coarse stones: carving them holds the page for less long. */
  sketch(look: MascotAppearance, size = 144): string | null {
    const { body, look: own } = this;
    if (body === null || !this.awake) return null;
    const under = this.under.color.clone();
    let guest: Body | null = null;
    try {
      this.look = look;
      guest = this.sculpt(look, true);
      guest.ring.hide();
      body.root.visible = false;
      this.stand.add(guest.root);
      this.body = guest;
      this.under.color.set(look.eyes);
      return this.take(guest, size);
    } finally {
      if (guest !== null) {
        this.stand.remove(guest.root);
        guest.dispose();
      }
      body.root.visible = true;
      this.body = body;
      this.look = own;
      this.under.color.copy(under);
      this.aim();
      this.render(0);
    }
  }

  private take(body: Body, size: number): string {
    const { mood, pose, face, hop, frame, ringShown, wide, onPhone, phone, play } = this;
    const { near } = play;
    const canvas = this.renderer.getSize(new Vector2());
    const ratio = this.renderer.getPixelRatio();
    const alone = (only: boolean): void => {
      this.ground.visible = !only;
      body.ring.group.visible = !only;
      this.stand.children.forEach((part) => (part.visible = !only || part === body.root));
    };
    alone(true);
    this.mood = 'idle';
    this.pose = poses.idle;
    this.face = this.expression('open');
    this.hop = 0;
    this.ringShown = 0;
    this.onPhone = false;
    this.phone = 0;
    play.near = 0;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(size, size, false);
      this.wide = 1;
      this.setFrame(0.5, 0.56, 7.2);
      this.render(0);
      return this.renderer.domElement.toDataURL('image/webp', 0.9);
    } finally {
      alone(false);
      this.mood = mood;
      this.pose = pose;
      this.face = face;
      this.hop = hop;
      this.ringShown = ringShown;
      this.onPhone = onPhone;
      this.phone = phone;
      play.near = near;
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(canvas.x, canvas.y, false);
      this.wide = wide;
      this.setFrame(frame.x, frame.y, frame.distance);
    }
  }

  private advance(delta: number, real: number): void {
    const body = this.body;
    if (body === null) {
      return;
    }
    this.time.value += delta;
    const time = this.time.value;
    // A short request can finish before the wake-up and greeting have played.
    const handsBusy =
      this.onPhone || this.prop !== null || this.mood === 'working' || this.mood === 'thinking';
    if (this.building) {
      this.build = handsBusy ? 1 : Math.min(1, this.build + real / 4.2);
      if (this.build >= 1) {
        this.building = false;
        this.ringShown = 1;
        this.hop = handsBusy ? 0 : 1;
        this.delight = 1.8;
      }
    }
    body.stone.uBuild.value = this.build;
    const awake = smooth(0.9, 1, this.build);
    this.delight = handsBusy ? 0 : Math.max(0, this.delight - real);
    // A portrait (including another golem in this scene) always has empty hands.
    const action = this.ringShown && !this.onPhone && this.phone === 0 ? this.prop : null;
    const pose = action ? workPose(action, time) : this.posing();
    const { play } = this;
    play.step(real, this.options.calm);
    const ease = this.options.calm ? 1 : 1 - Math.exp(-real * 7);
    this.pose = easePose(this.pose, pose, ease, real);
    const now = this.pose;

    const face = (this.mood === 'asleep' ? null : play.face) ?? pose.face;
    const goal = this.expression(face);
    const faceEase = this.options.calm ? 1 : 1 - Math.exp(-real * 13);
    this.face = {
      left: blend(this.face.left, goal.left, faceEase),
      right: blend(this.face.right, goal.right, faceEase),
      blush: this.face.blush + (goal.blush - this.face.blush) * faceEase,
    };
    writeStroke(body.visor.uLeftA.value, body.visor.uLeftB.value, this.face.left);
    writeStroke(body.visor.uRightA.value, body.visor.uRightB.value, this.face.right);
    body.visor.uBlush.value = this.face.blush;

    if (time > this.nextBlink) {
      this.blink = 1;
      this.nextBlink = time + 2.2 + ((time * 7.13) % 3.4);
    }
    this.blink = Math.max(0, this.blink - delta * 6.5);
    const lids = Math.sin(Math.min(1, this.blink) * Math.PI);
    body.visor.uBlink.value = face === 'happy' || face === 'asleep' ? 0 : lids;

    this.heard += (this.voice - this.heard) * Math.min(1, real * 18);
    body.visor.uVoice.value = this.heard;
    body.visor.uMouth.value = now.mouth;
    const wander = new Vector2(
      Math.sin(time * 0.43) * 0.02 + Math.sin(time * 0.91) * 0.012,
      Math.sin(time * 0.37) * 0.012,
    );
    const wanted = new Vector2(
      now.gazeX + this.pointer.x * 0.13 * now.follow,
      now.gazeY + this.pointer.y * 0.085 * now.follow,
    ).add(wander);
    if (play.dizzy > 0) {
      const round = Math.min(1, play.dizzy) * (this.options.calm ? 0 : 0.09);
      wanted.x += Math.cos(play.dizzy * 9) * round;
      wanted.y += Math.sin(play.dizzy * 9) * round;
    }
    this.gaze.lerp(wanted, this.options.calm ? 1 : Math.min(1, real * (play.dizzy > 0 ? 14 : 6)));
    body.visor.uGaze.value.copy(this.gaze);
    const flicker = this.build < 1 ? awake * (0.6 + 0.4 * Math.sin(time * 40)) : 1;
    body.visor.uLit.value = now.lit * flicker;
    body.stone.uSeam.value =
      now.seam * (0.35 + 0.65 * this.build) +
      this.heard * 0.9 +
      (1 - this.build) * 0.4 +
      play.near * 0.35;
    body.stone.uMark.value = (now.mark + this.heard * 1.6 + play.near * 0.25) * awake;
    body.chest.intensity = (0.55 + now.seam * 0.75 + this.heard * 1.6) * now.lit * awake;
    this.under.intensity =
      (1.9 + now.seam * 1.3 + this.heard * 2.6) * now.lit * (0.35 + 0.65 * this.build);

    this.hop = Math.max(0, this.hop - real * 1.7);
    const jump = Math.sin(this.hop * Math.PI) ** 2 * 0.2 * (this.options.calm ? 0 : 1);
    const breath = Math.sin(time * now.pace);
    const press = Math.sin(time * now.pace * 2) * now.bob * 0.35;
    const pressed = play.squash.at;
    const girth = 1 - press * 0.5 + pressed * 0.45;
    body.torso.position.y =
      body.plan.standing * (1 - pressed * 0.8) + now.lift + breath * now.bob + jump;
    body.torso.scale.set(girth, 1 + press + jump * 0.12 - pressed, girth);
    const rock = Math.sin(time * now.pace * 0.5) * now.bob;
    const nod = Math.max(0, Math.sin(time * 5.4)) * (Math.sin(time * 1.35) > 0.1 ? 1 : 0) * now.nod;
    body.torso.rotation.set(
      now.lean + nod - this.pointer.y * 0.05 * now.follow + play.lean.at,
      now.turn + this.pointer.x * 0.2 * now.follow,
      now.tilt + rock * 0.7 + play.tilt.at,
    );
    body.root.position.y = jump * 0.75 + play.lift;
    body.figure.rotation.y = play.turn;
    // Its feet look for the ground.
    const dangling = Math.min(1, play.lift * 2.5);
    body.legs.forEach((leg, index) => {
      leg.rotation.x = Math.sin(time * 7 + index * Math.PI) * 0.4 * dangling;
    });
    this.shade.opacity = 1 - 0.65 * dangling;

    const swing = Math.sin(time * now.pace) * now.armSwing;
    const out = now.armOut + play.flung;
    const { left, right } = body.arms;
    if (!body.feline) {
      poseArm(left, Math.max(now.armLeft, play.left.at), out, swing, time, this.build);
      poseArm(right, Math.max(now.armRight, play.right.at), out, -swing, time + 1.4, this.build);
    }
    right.pivot.position.copy(body.plan.shoulder);
    restChin(right.pivot, body.plan, now.chin * (1 - smooth(0, 1, play.right.at)), time, this.grip);
    this.hold(body, real);
    if (action || this.tools) this.useProp(body, action, real, ease);

    body.crown.rotation.set(
      Math.sin(time * 1.3) * 0.035 - jump * 0.8,
      0,
      Math.sin(time * 1.05 + 1) * 0.05 + rock * 1.5,
    );
    const sprout = smooth(0.93, 1, this.build);
    const pop = Math.max(1e-3, sprout * (1 + Math.sin(sprout * Math.PI) * 0.3));
    body.crown.scale.setScalar(pop);
    body.moss.visible = !body.feline && sprout > 0.02;
    if (body.feline) {
      body.feline.group.visible = this.build > 0.28;
      body.feline.group.scale.setScalar(0.78 * smooth(0.28, 0.95, this.build));
      body.feline.animate(
        this.options.calm ? 0 : time,
        this.gaze.x * 5,
        this.gaze.y * 5,
        this.options.calm ? 0 : this.delight,
        face === 'asleep' ? 1 : lids,
        face === 'happy',
        now.lit,
        this.heard,
      );
      body.feline.useProp(action, time, this.tools?.shown ?? 0);
    }
    body.mask.scale.setScalar(0.06 + 0.94 * smooth(0.3, 0.78, this.build));
    body.ember.visible = this.build < 0.98;
    const beat = 1 + 0.12 * Math.sin(time * 3.1) + 0.05 * Math.sin(time * 7.7);
    body.ember.scale.setScalar(
      (1.5 + 1.6 * this.build) * beat * (1 - smooth(0.7, 0.98, this.build)) + 1e-3,
    );
    body.warmth.value = this.ringShown * awake;
    body.ring.update({
      spin: delta,
      real,
      time,
      speed: now.ring,
      shown: this.ringShown,
    });
  }

  private useProp(body: Body, action: WorkProp | null, delta: number, ease: number): void {
    if (!this.tools) {
      this.tools = new WorkProps(body.plan, body.stone.uGlow.value, body.arms.right.geometry);
      body.torso.add(this.tools.group);
    }
    const tools = this.tools;
    const { left, right } = body.arms;
    left.pivot.position.copy(body.plan.shoulder);
    left.pivot.position.x *= -1;
    // Rendering a portrait must not restart the action on the next live frame.
    tools.group.visible = this.ringShown !== 0;
    if (!tools.group.visible) return;
    tools.group.position.y = action === 'laptop' ? 0 : -(body.feline?.sink ?? 0);
    tools.update(action, this.time.value, this.options.calm ? 1 : delta * 6);
    body.ring.align(body.plan.standing - 0.06 - (action ? 0.27 : 0), action === 'hourglass', ease);
    if (!action) return;
    this.placeHand(right, tools.right, tools.shown);
    if (action === 'read' || action === 'laptop') this.placeHand(left, tools.left, tools.shown);
  }

  private placeHand({ pivot, side }: Limb, target: Vector3, share: number): void {
    this.grip.set(target.x - side * 0.34, target.y + WorkProps.gripLift, target.z - 0.07);
    pivot.position.lerp(this.grip, share);
    pivot.rotation.x *= 1 - share;
    pivot.rotation.z *= 1 - share;
  }

  private posing(): Pose {
    if (this.delight > 0 && this.mood !== 'asleep') return poses.happy;
    if (this.mood === 'thinking' && !this.onPhone) return thinkingPose(this.time.value);
    return (this.onPhone ? callPoses[this.mood] : undefined) ?? poses[this.mood];
  }

  /** The telephone, and the hand that goes with it. */
  private hold(body: Body, real: number): void {
    const share = this.options.calm ? 1 : Math.min(1, real * 2.6);
    this.phone += Math.sign((this.onPhone ? 1 : 0) - this.phone) * share;
    this.phone = Math.min(1, Math.max(0, this.phone));
    const { near, sound, ringing } = this.pose;
    const shown = smooth(0, 1, this.phone);
    body.handset.update({
      time: this.time.value,
      shown,
      near,
      ringing: this.options.calm ? 0 : ringing,
      sound,
      level: sound > 0 ? this.heard : 0.5 + 0.5 * Math.sin(this.time.value * 9),
    });
    if (shown === 0) return;
    const { pivot } = body.arms.right;
    const hand = body.handset.grip(near, this.grip).sub(body.plan.hand);
    pivot.position.lerp(hand, shown);
    pivot.rotation.x *= 1 - shown;
    pivot.rotation.z *= 1 - shown;
  }

  private expression(face: Face): Expression {
    const gaze = (this.look?.sculpt ?? defaultSculpt).gaze;
    switch (face) {
      case 'open':
        return expressions.open(gaze);
      case 'wide':
        return expressions.wide(gaze);
      case 'wondering':
        return expressions.wondering(gaze);
      case 'pensive':
        return expressions.pensive();
      case 'happy':
        return expressions.happy();
      case 'focused':
        return expressions.focused();
      case 'asleep':
        return expressions.asleep();
    }
  }

  /** The stones depend on the shape alone, so a new color or crown keeps them. */
  private moldOf({ shape, seed }: MascotAppearance): Mold {
    const key = `${shape}:${seed}`;
    if (this.mold?.key !== key) {
      this.mold = moldFrom(key, anatomy(shape, seed));
    }
    return this.mold;
  }

  private sculpt(look: MascotAppearance, small = false): Body {
    const { stone: kind, sigil, aura } = look.sculpt ?? defaultSculpt;
    const mold = small ? moldFrom('', anatomy(look.shape, look.seed)) : this.moldOf(look);
    const { plan, facets } = mold;
    let cast = 0;
    const eyes = new Color(look.eyes);
    const moss = new Color(look.moss);
    const color = new Color(look.color);
    const recipe = stoneRecipes[kind];
    const { grade } = this;
    const uniforms: StoneUniforms = {
      uBuild: { value: this.build },
      uTime: this.time,
      uGlow: { value: eyes },
      uSeam: { value: 0.5 },
      uMark: { value: 1 },
    };
    const sigilMap = new CanvasTexture(drawSigil(sigil));
    sigilMap.anisotropy = 4;
    const base = {
      color,
      moss,
      recipe,
      sigil: sigilMap,
      octaves: grade.grain,
      facets: facets.texture,
      room: this.environment.texture,
    };
    const skin = stoneMaterial(
      {
        ...base,
        belly: { center: plan.belly.center, size: plan.belly.size },
        mossLine: plan.crown.y - 0.1,
        shell: plan.shell,
      },
      uniforms,
    );
    const limbs = stoneMaterial({ ...base, belly: null, mossLine: 3, shell: null }, uniforms);
    const loose = stoneMaterial(
      { ...base, belly: null, mossLine: 0.5, shell: null },
      { ...uniforms, uBuild: { value: 1 } },
    );
    const shadow = stoneDepthMaterial(uniforms);
    const parts: BufferGeometry[] = [];
    const loosen: { dispose(): void }[] = small ? [facets.texture] : [];
    const cut = small ? 'rough' : grade.cut;
    const tufts = grade.moss * (small ? 0.35 : 1);
    const mesh = (
      stones: readonly Stone[],
      material: MeshStandardMaterial,
      fine: CutKind = cut,
    ): Mesh => {
      const geometry = (mold.carved[cast] ??= carve(stones, cuts[fine], facets));
      cast += 1;
      if (small) parts.push(geometry);
      const made = new Mesh(geometry, material);
      made.castShadow = true;
      made.receiveShadow = true;
      made.customDepthMaterial = shadow;
      made.frustumCulled = false;
      return made;
    };

    const root = new Group();
    const torso = new Group();
    const bodyMesh = mesh(plan.body, skin);
    torso.add(bodyMesh);

    const visorShape = new SphereGeometry(1, 64, 48);
    visorShape.scale(plan.visor.radii.x, plan.visor.radii.y, plan.visor.radii.z);
    parts.push(visorShape);
    const visor = visorUniforms(
      eyes,
      new Vector4(
        plan.visor.width * 0.56,
        plan.visor.center.y,
        plan.visor.width,
        plan.visor.height,
      ),
      this.time,
    );
    const glass = visorMaterial(visor);
    const mask = new Mesh(visorShape, glass);
    mask.receiveShadow = true;
    torso.add(mask);

    const chest = new PointLight(eyes, 2, 2.6, 1.8);
    chest.position.set(0, plan.visor.center.y - 0.02, plan.visor.radii.z + 0.34);
    torso.add(chest);

    const arm = (stones: readonly Stone[], side: number): Limb => {
      const pivot = new Group();
      pivot.position.set(side * plan.shoulder.x, plan.shoulder.y, plan.shoulder.z);
      const rock = mesh(stones, limbs);
      pivot.add(rock);
      torso.add(pivot);
      return { pivot, side, geometry: rock.geometry };
    };
    const figure = new Group();
    const legs: Mesh[] = [];
    const left = arm(plan.arms.left, -1);
    const right = arm(plan.arms.right, 1);
    for (const [stones, side] of [
      [plan.legs.left, -1],
      [plan.legs.right, 1],
    ] as const) {
      const leg = mesh(stones, limbs);
      leg.position.set(side * plan.hip.x, plan.standing + plan.hip.y, plan.hip.z);
      legs.push(leg);
    }
    figure.add(torso, ...legs);
    root.add(figure);

    const tuft: InstancedMesh = mossTufts(
      bodyMesh.geometry,
      plan.depth,
      [
        { at: plan.crown, reach: 0.44, count: Math.round(2100 * tufts) },
        {
          at: new Vector3(
            plan.belly.center.x - 0.52,
            plan.belly.center.y + 0.3,
            plan.belly.center.z,
          ),
          reach: 0.24,
          count: Math.round(480 * tufts),
        },
        {
          at: new Vector3(plan.shoulder.x * 0.86, plan.crown.y * 0.62, 0.5),
          reach: 0.2,
          count: Math.round(300 * tufts),
        },
      ],
      moss,
      look.seed,
    );
    const top = new Group();
    top.position.copy(plan.crown).y -= 0.02;
    const plant = crown(look.sprout, { moss, eyes }, this.glow, look.seed);
    top.add(plant);
    const ember = halo(this.glow, eyes, 1, 1.5);
    torso.add(top, tuft, ember);

    const ring = new HaloRing(eyes, this.glow, aura === 'halo');
    ring.group.position.y = plan.standing - 0.06;
    root.add(ring.group);
    const handset = new Handset(eyes, plan.phone.ear, plan.phone.off, plan.phone.socket);
    torso.add(handset.group);
    const feline = look.species ? createFeline(look, look.species, this.glow) : null;
    if (feline) {
      // Keep the existing interaction rig, props, floor and ring for both silhouettes.
      for (const part of [bodyMesh, mask, chest, top, tuft, left.pivot, right.pivot, ...legs])
        part.visible = false;
      torso.add(feline.group);
      feline.group.position.y = -plan.standing;
      feline.group.scale.setScalar(0.78);
      handset.group.position.y = -feline.sink;
    }
    const warmth: IUniform<number> = { value: 0 };
    if (aura === 'embers') {
      const sparks = embers(eyes, this.glow, this.time, warmth, look.seed);
      parts.push(sparks.geometry);
      loosen.push(sparks.material);
      root.add(sparks);
    }
    const rubble = mesh(plan.rubble, loose, 'rough');
    rubble.customDepthMaterial = undefined;
    // The tail of the loaf lies on the ground, where a stone would run through it.
    if (feline?.sink) rubble.scale.set(1.2, 1, 1.2);
    this.stand.add(rubble);
    return this.finish(
      {
        root,
        figure,
        feline,
        torso,
        legs,
        holds: holdsOf(plan, torso, left.pivot, right.pivot, legs, feline?.sink),
        arms: { left, right },
        crown: top,
        moss: tuft,
        mask,
        ember,
        plan,
        stone: uniforms,
        visor,
        ring,
        handset,
        warmth,
        chest,
      },
      parts,
      [skin, limbs, loose, shadow, glass, sigilMap, ...loosen],
      rubble,
      tuft,
      plant,
    );
  }

  private finish(
    body: Omit<Body, 'dispose'>,
    geometries: readonly BufferGeometry[],
    resources: readonly { dispose(): void }[],
    rubble: Mesh,
    tuft: InstancedMesh,
    plant: Group,
  ): Body {
    return {
      ...body,
      dispose: () => {
        this.stand.remove(rubble);
        geometries.forEach((geometry) => geometry.dispose());
        resources.forEach((resource) => resource.dispose());
        tuft.geometry.dispose();
        release(tuft.material);
        tuft.dispose();
        body.ember.material.dispose();
        plant.traverse((part) => {
          if (part instanceof Mesh) part.geometry.dispose();
          if (part instanceof Mesh || part instanceof Sprite) release(part.material);
        });
        body.ring.dispose();
        body.feline?.dispose();
        body.handset.dispose();
      },
    };
  }

  dispose(): void {
    this.tools?.dispose();
    this.body?.dispose();
    if (this.mold !== null) releaseMold(this.mold);
    this.floor.dispose();
    this.glow.dispose();
    this.environment.dispose();
    this.kept.forEach((resource) => resource.dispose());
    this.renderer.dispose();
    // A browser keeps few contexts: without this the next golem can wait for the garbage collector.
    this.renderer.forceContextLoss();
  }
}

function moldFrom(key: string, plan: Anatomy): Mold {
  const { body, arms, legs, rubble } = plan;
  const stones = [body, arms.left, arms.right, legs.left, legs.right, rubble].flat();
  return { key, plan, facets: new FacetMap(stones), carved: [] };
}

function releaseMold(mold: Mold): void {
  mold.carved.forEach((geometry) => geometry.dispose());
  mold.facets.texture.dispose();
}

function release(material: Material | Material[]): void {
  (Array.isArray(material) ? material : [material]).forEach((one) => one.dispose());
}

function poseArm(
  limb: Limb,
  raise: number,
  out: number,
  swing: number,
  time: number,
  build: number,
): void {
  const { pivot, side } = limb;
  const raised = Math.min(1, raise / 2);
  const wave = raised * Math.sin(time * 5.2) * 0.14;
  pivot.rotation.set(
    swing * (1 - raised),
    0,
    side * (raise + out + wave + Math.sin(time * 1.5) * 0.025),
  );
  pivot.visible = build > 0;
}

function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function radial(stops: readonly (readonly [number, string])[]): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const pen = canvas.getContext('2d');
  if (pen !== null) {
    const fill = pen.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [at, color] of stops) {
      fill.addColorStop(at, color);
    }
    pen.fillStyle = fill;
    pen.fillRect(0, 0, 128, 128);
  }
  return new CanvasTexture(canvas);
}

/** Kept in the curve of the screen: in even steps, the faint end of the light would show its edges. */
function softDot(): CanvasTexture {
  const dot = radial(
    Array.from({ length: 33 }, (_, index) => {
      const at = index / 32;
      const light = new Color().setScalar(Math.max(0, Math.exp(-at * at * 9) * (1 - at) ** 1.2));
      return [at, `#${light.getHexString()}`] as const;
    }),
  );
  dot.colorSpace = SRGBColorSpace;
  return dot;
}

function darkDot(): CanvasTexture {
  return radial([
    [0, 'rgba(0,0,0,0.95)'],
    [0.35, 'rgba(0,0,0,0.7)'],
    [0.7, 'rgba(0,0,0,0.2)'],
    [1, 'rgba(0,0,0,0)'],
  ]);
}

/** A dark photo studio: one large soft box above, a cold strip behind, a warm floor. */
function studio(renderer: WebGLRenderer): WebGLRenderTarget {
  const room = new Scene();
  const panel = (color: string, power: number, wide: number, tall: number, at: Vector3): void => {
    const box = new Mesh(
      new PlaneGeometry(wide, tall),
      new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power) }),
    );
    box.position.copy(at);
    box.lookAt(0, 0, 0);
    room.add(box);
  };
  const shell = new Mesh(
    new SphereGeometry(12, 24, 16),
    new MeshBasicMaterial({ color: new Color('#15131c'), side: 1 }),
  );
  room.add(shell);
  panel('#ffeedd', 9, 6, 4, new Vector3(-4, 7, 4));
  panel('#ffffff', 2.4, 3, 7, new Vector3(8, 2, 3));
  panel('#8f8bff', 4.5, 2.4, 7, new Vector3(6, 2.5, -6));
  panel('#ff9f66', 2.6, 8, 3, new Vector3(0, -6, 5));
  panel('#ffd0a8', 2.2, 2.4, 6, new Vector3(-8, 1, -3));
  const generator = new PMREMGenerator(renderer);
  const target = generator.fromScene(room, 0.03);
  generator.dispose();
  room.traverse((part) => {
    if (part instanceof Mesh) {
      part.geometry.dispose();
      part.material.dispose();
    }
  });
  return target;
}

function wetFloor(size: number): Reflector {
  const floor = new Reflector(new CircleGeometry(4.6, 48), {
    textureWidth: size,
    textureHeight: size,
    clipBias: 0.001,
    multisample: 0,
    shader: {
      name: 'WetFloor',
      uniforms: {
        color: { value: null },
        tDiffuse: { value: null },
        textureMatrix: { value: null },
        uSoft: { value: Math.log2(size * 0.008) },
      },
      vertexShader: `
        uniform mat4 textureMatrix;
        varying vec4 vUvw;
        varying vec2 vAt;
        void main() {
          vUvw = textureMatrix * vec4(position, 1.0);
          vAt = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uSoft;
        varying vec4 vUvw;
        varying vec2 vAt;
        float spread(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
        void main() {
          vec2 uv = vUvw.xy / vUvw.w;
          float spin = spread(gl_FragCoord.xy) * 6.2831853;
          vec4 sum = vec4(0.0);
          float total = 0.0;
          for (int i = 0; i < 18; i++) {
            float f = (float(i) + 0.5) / 18.0;
            float a = spin + float(i) * 2.3999632;
            float r = sqrt(f);
            float w = 1.0 - 0.6 * f;
            sum += textureLod(tDiffuse, uv + vec2(cos(a) * 0.012, sin(a) * 0.03) * r, uSoft) * w;
            total += w;
          }
          sum /= total;
          float fade = smoothstep(4.4, 0.6, length(vAt * vec2(1.0, 1.5)));
          gl_FragColor = sum * 0.34 * fade;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.a = max(gl_FragColor.a, max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)));
        }`,
    },
  });
  floor.rotation.x = -Math.PI / 2;
  // Read from a small copy: a bright glint on polished stone would leave dots between the samples.
  const mirror = floor.getRenderTarget().texture;
  mirror.generateMipmaps = true;
  mirror.minFilter = LinearMipmapLinearFilter;
  const material = floor.material as ShaderMaterial;
  material.transparent = true;
  material.depthWrite = false;
  material.blending = CustomBlending;
  material.blendSrc = OneFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  return floor;
}
