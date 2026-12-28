import { MathUtils, type Group, type Vector3 } from 'three';
import type { Anatomy } from './anatomy';
import { poses, type Pose } from './moods';

const pace = 1.12;
const glance = (time: number) => 0.5 + 0.5 * Math.tanh(3 * (Math.sin(time * pace) - 0.48));

/** The eyes go looking for an idea a moment before the head follows. */
export function thinkingPose(time: number): Pose {
  const base = poses.thinking;
  const eyes = glance(time);
  const head = glance(time - 0.25);
  return {
    ...base,
    gazeX: base.gazeX + eyes * 0.09,
    gazeY: base.gazeY - eyes * 0.025,
    turn: base.turn + head * 0.24,
    tilt: base.tilt + head * 0.12,
    lean: base.lean + head * 0.06,
  };
}

/** Bring the fist around the cheek, then rest the lower rim of the visor on it. */
export function restChin(
  pivot: Group,
  plan: Anatomy,
  amount: number,
  time: number,
  offset: Vector3,
): void {
  const fist = plan.arms.right[1]?.center;
  if (!fist || amount <= 0.001) return;
  const { shell, visor } = plan;
  const reach = MathUtils.smoothstep(amount, 0, 1);
  // Two small taps, then a pause with the hand still touching the chin.
  const beat = Math.max(0, Math.sin(time * pace)) ** 4;
  const tap = beat * (0.5 + 0.5 * Math.cos(time * pace * 10));
  const x = visor.width * 0.42 + tap * 0.025;
  const y = visor.center.y - fist.x * 1.18 - tap * 0.065;
  const z = shell.size.z + fist.x * 0.91;

  // Turn the wrist under the fist. Steer the fist itself along an arc so the
  // two stones stay together and the hand clears the face on the way in.
  const { position, rotation } = pivot;
  position.add(offset.copy(fist).applyEuler(rotation));
  const arc = (reach * Math.PI) / 2;
  position.x = MathUtils.lerp(position.x, x, 1 - Math.cos(arc));
  position.y = MathUtils.lerp(position.y, y, reach) - 0.1 * Math.sin(2 * arc);
  position.z = MathUtils.lerp(position.z, z, Math.sin(arc));
  rotation.x = MathUtils.lerp(rotation.x, 0.36, reach);
  rotation.z = MathUtils.lerp(rotation.z, -3.05 + tap * 0.1, reach);
  position.sub(offset.copy(fist).applyEuler(rotation));
}
