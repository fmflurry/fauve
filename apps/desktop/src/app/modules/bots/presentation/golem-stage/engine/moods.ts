import type { GolemMood } from '@/modules/bots/core/rules/companion';

export type Face = 'open' | 'wide' | 'happy' | 'focused' | 'wondering' | 'pensive' | 'asleep';

/** Every number a mood sets. The scene eases from one pose to the next. */
export type Pose = {
  readonly face: Face;
  /** Height and pace of the breath. */
  readonly bob: number;
  readonly pace: number;
  readonly lift: number;
  readonly lean: number;
  readonly tilt: number;
  readonly turn: number;
  readonly armLeft: number;
  readonly armRight: number;
  readonly armOut: number;
  readonly armSwing: number;
  /** How far the free hand has come up under the chin. */
  readonly chin: number;
  readonly gazeX: number;
  readonly gazeY: number;
  /** 0 ignores the pointer, 1 follows it. */
  readonly follow: number;
  readonly seam: number;
  readonly mark: number;
  readonly lit: number;
  readonly ring: number;
  readonly mouth: number;
  /** How deep the golem nods, for somebody who talks to it. */
  readonly nod: number;
  /** On the telephone: 1 holds it at the ear, 0 away from it. */
  readonly near: number;
  /** On the telephone: below 0 the sound comes in, above 0 it goes out. */
  readonly sound: number;
  readonly ringing: number;
};

const idle: Pose = {
  face: 'open',
  bob: 0.02,
  pace: 1.5,
  lift: 0,
  lean: 0,
  tilt: 0,
  turn: 0,
  armLeft: 0,
  armRight: 0,
  armOut: 0,
  armSwing: 0.05,
  chin: 0,
  gazeX: 0,
  gazeY: 0,
  follow: 1,
  seam: 0.5,
  mark: 0.85,
  lit: 1,
  ring: 0.35,
  mouth: 0,
  nod: 0,
  near: 1,
  sound: 0,
  ringing: 0,
};

const thinking: Pose = {
  ...idle,
  face: 'wondering',
  lean: -0.03,
  gazeY: 0.07,
  follow: 0.1,
  seam: 1.1,
  mark: 1.3,
  ring: 1.5,
  pace: 1.9,
};

export const poses: Record<GolemMood, Pose> = {
  idle,
  listening: {
    ...idle,
    face: 'wide',
    lean: 0.07,
    tilt: 0.07,
    armOut: 0.05,
    seam: 0.8,
    mark: 1.1,
    follow: 0.7,
    bob: 0.014,
    ring: 0.5,
  },
  hearing: {
    ...idle,
    face: 'wide',
    lean: 0.1,
    tilt: 0.1,
    armOut: 0.06,
    seam: 1,
    mark: 1.3,
    follow: 0.5,
    bob: 0.012,
    ring: 0.7,
    nod: 0.09,
  },
  dialing: {
    ...idle,
    face: 'wide',
    bob: 0.03,
    pace: 5,
    armLeft: 1.1,
    seam: 1,
    mark: 1.3,
    follow: 0.2,
    gazeX: 0.09,
    ring: 1,
  },
  muted: {
    ...idle,
    face: 'wondering',
    tilt: 0.05,
    seam: 0.35,
    mark: 0.5,
    lit: 0.75,
    gazeX: 0.07,
    gazeY: -0.05,
    follow: 0.2,
    ring: 0.2,
  },
  thinking: {
    ...thinking,
    face: 'pensive',
    lean: -0.055,
    tilt: -0.18,
    turn: -0.17,
    gazeX: -0.045,
    gazeY: 0.055,
    chin: 1,
    mouth: 0.32,
    armOut: -0.61,
    armSwing: 0.024,
  },
  working: {
    ...idle,
    face: 'focused',
    lean: 0.06,
    bob: 0.03,
    pace: 4.4,
    armSwing: 0.34,
    gazeY: -0.03,
    follow: 0.35,
    seam: 1.5,
    mark: 1.5,
    ring: 1.15,
  },
  speaking: {
    ...idle,
    face: 'open',
    bob: 0.024,
    pace: 2.6,
    armSwing: 0.16,
    armOut: 0.1,
    seam: 0.9,
    mark: 1.2,
    mouth: 1,
    ring: 0.6,
  },
  asking: {
    ...idle,
    face: 'wide',
    lean: 0.05,
    tilt: 0.05,
    armRight: 2.5,
    armSwing: 0.12,
    seam: 0.9,
    mark: 1.5,
    ring: 0.5,
  },
  presenting: {
    ...idle,
    face: 'happy',
    turn: 0.42,
    tilt: 0.05,
    armRight: 1.15,
    armOut: 0.16,
    armSwing: 0.03,
    gazeX: 0.08,
    follow: 0.15,
    seam: 1,
    mark: 1.3,
    ring: 0.8,
  },
  happy: {
    ...idle,
    face: 'happy',
    bob: 0.06,
    pace: 6,
    armLeft: 2.1,
    armRight: 2.3,
    armOut: 0.12,
    seam: 1.2,
    mark: 1.5,
    follow: 0.4,
    ring: 1.4,
  },
  asleep: {
    ...idle,
    face: 'asleep',
    bob: 0.026,
    pace: 0.8,
    lift: -0.05,
    lean: 0.12,
    seam: 0.12,
    mark: 0.22,
    lit: 0.42,
    follow: 0,
    ring: 0.1,
    armSwing: 0,
  },
};

/** What a call changes: the golem has a telephone in one hand. */
export const callPoses: Partial<Record<GolemMood, Pose>> = {
  dialing: {
    ...poses.dialing,
    near: 0.12,
    ringing: 1,
  },
  listening: {
    ...poses.listening,
    lean: 0.03,
    tilt: -0.1,
    turn: 0.1,
    follow: 0.4,
    armSwing: 0.08,
    sound: -0.25,
  },
  hearing: {
    ...poses.hearing,
    tilt: -0.24,
    turn: 0.26,
    follow: 0.15,
    sound: -1,
  },
  thinking: {
    ...thinking,
    armLeft: 1.7,
    tilt: 0.16,
    turn: -0.2,
    gazeX: -0.08,
    near: 0.45,
  },
  speaking: {
    ...poses.speaking,
    tilt: -0.05,
    turn: 0.14,
    armLeft: 0.75,
    armSwing: 0.34,
    follow: 0.5,
    sound: 1,
  },
  muted: {
    ...poses.muted,
    near: 0,
  },
};

export type Easing = Omit<Pose, 'face'>;

const easedKeys = (Object.keys(idle) as (keyof Pose)[]).filter(
  (key) => key !== 'face' && key !== 'chin',
);

export function easePose(from: Easing, to: Pose, share: number, elapsed: number): Easing {
  const next: Record<keyof Easing, number> = { ...from };
  for (const key of easedKeys) {
    next[key] += (to[key] - from[key]) * share;
  }
  // The hand follows its own smooth curve. Travel it at the same pace both ways,
  // even when a short thought ends before the hand reaches the chin.
  const step = share === 1 ? 1 : elapsed / 0.38;
  next.chin = from.chin + Math.max(-step, Math.min(step, to.chin - from.chin));
  return next;
}
