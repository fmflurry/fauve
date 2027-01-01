import { mascotShapes } from '@fauve/shared';
import { Group, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { anatomy } from './anatomy';
import { callPoses, easePose, poses } from './moods';
import { restChin, thinkingPose } from './thinker';
import { workPose } from './work-props';

describe('the thinking golem', () => {
  it.each(mascotShapes)('taps below the eyes and in front of the %s shell', (shape) => {
    const plan = anatomy(shape, 41);
    const fist = plan.arms.right[1]!.center;
    const pivot = new Group();
    const offset = new Vector3();
    const hand = (time: number) => {
      pivot.position.copy(plan.shoulder);
      pivot.rotation.set(0, 0, 0);
      restChin(pivot, plan, 1, time, offset);
      return pivot.localToWorld(fist.clone());
    };
    const heights = [];
    for (let frame = 0; frame < 60; frame++) {
      const point = hand(frame / 10);
      expect(point.y).toBeLessThan(plan.visor.center.y - 0.3);
      expect(point.z).toBeGreaterThan(plan.shell.size.z);
      expect(point.x).toBeGreaterThan(0);
      expect(point.x).toBeLessThan(plan.visor.width);
      heights.push(point.y);
    }
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.03);
  });

  it('looks to the side and tilts, leaving the hand free for calls and tools', () => {
    const away = thinkingPose(1.4);
    const back = thinkingPose(4);
    expect(away.chin).toBe(1);
    expect(away.gazeX).toBeGreaterThan(0);
    expect(back.gazeX).toBeLessThan(0);
    expect(away.tilt).toBeGreaterThan(back.tilt);
    expect(callPoses.thinking?.chin).toBe(0);
    for (const prop of ['read', 'search', 'write', 'hourglass', 'laptop'] as const) {
      expect(workPose(prop, 1).chin).toBe(0);
    }
  });

  it('reverses a short gesture smoothly and settles immediately for reduced motion', () => {
    const raised = easePose(poses.idle, poses.thinking, 0.5, 0.1);
    const returning = easePose(raised, poses.speaking, 0.25, 0.05);
    expect(raised.chin).toBeLessThan(1);
    expect(returning.chin).toBeCloseTo(raised.chin / 2);
    expect(easePose(returning, poses.speaking, 0.5, 0.1).chin).toBe(0);
    expect(easePose(poses.idle, poses.thinking, 1, 0).chin).toBe(1);
    expect(easePose(poses.thinking, poses.idle, 1, 0).chin).toBe(0);
  });
});
