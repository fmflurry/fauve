import { Group, Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { anatomy } from './anatomy';
import { holdsOf, partUnder } from './holds';

describe('partUnder', () => {
  const plan = anatomy('round', 7);

  function stand(turn = 0, sink = 0) {
    const figure = new Group();
    const torso = new Group();
    torso.position.y = plan.standing;
    const [left, right] = [-1, 1].map((side) => {
      const pivot = new Group();
      pivot.position.set(side * plan.shoulder.x, plan.shoulder.y, plan.shoulder.z);
      torso.add(pivot);
      return pivot;
    }) as [Group, Group];
    const legs = [-1, 1].map((side) => {
      const leg = new Group();
      leg.position.set(side * plan.hip.x, plan.standing + plan.hip.y, plan.hip.z);
      return leg;
    });
    figure.add(torso, ...legs);
    figure.rotation.y = turn;
    figure.updateMatrixWorld(true);
    const holds = holdsOf(plan, torso, left, right, legs, sink);
    /** What a straight look from the front meets, `up` from the middle of the body. */
    const at = (x: number, up: number) =>
      partUnder(new Ray(new Vector3(x, plan.standing + up, 9), new Vector3(0, 0, -1)), holds);
    const { shoulder, hip } = plan;
    const hand = plan.arms.right.at(-1)?.center.clone().add(shoulder) ?? shoulder;
    return { at, hand, foot: hip };
  }

  it('finds each part of a golem that faces its owner', () => {
    const { at, hand, foot } = stand();
    expect(at(0, 0.1)).toBe('face');
    expect(at(0, -0.6)).toBe('belly');
    expect(at(plan.crown.x, plan.crown.y + 0.3)).toBe('head');
    expect(at(hand.x, hand.y)).toBe('right hand');
    expect(at(-hand.x, hand.y)).toBe('left hand');
    expect(at(foot.x, foot.y - 0.35)).toBe('foot');
    expect(at(0, 2.5)).toBeNull();
    expect(at(3, 0)).toBeNull();
  });

  it('finds the back of a golem that is turned away, and its hands on the other side', () => {
    const { at, hand } = stand(Math.PI);
    expect(at(0, 0.1)).toBe('side');
    expect(at(hand.x, hand.y)).toBe('left hand');
  });

  it('looks for the head lower on a figure whose head sits lower', () => {
    expect(stand().at(0, 0.45)).toBe('face');
    expect(stand(0, 0.22).at(0, 0.45)).toBe('head');
  });
});
