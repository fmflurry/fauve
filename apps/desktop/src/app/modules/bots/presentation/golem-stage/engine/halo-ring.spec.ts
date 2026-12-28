import { Color, Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { HaloRing } from './halo-ring';

const job = (id: string) => ({ id, color: '#5ee0c8', waiting: false });
const frame = { spin: 1 / 60, real: 1 / 60, time: 0, speed: 0.5, shown: 1 };

describe('HaloRing', () => {
  const ring = () => new HaloRing(new Color('#ff9a3c'), new Texture(), true);
  const light = (of: HaloRing, id: string) => of.positions().find((one) => one.id === id)?.at;
  const run = (of: HaloRing, change: Partial<typeof frame> = {}) => {
    for (let n = 0; n < 240; n += 1) of.update({ ...frame, ...change });
  };

  it('keeps one light per job, and one alone without any', () => {
    const halo = ring();
    expect(halo.positions()).toEqual([]);
    halo.setSparks([job('a'), job('b')]);
    expect(halo.positions().map((one) => one.id)).toEqual(['a', 'b']);
    halo.setSparks([job('b')]);
    expect(halo.positions().map((one) => one.id)).toEqual(['b']);
  });

  it('lowers the ring smoothly for the hourglass and restores it afterwards', () => {
    const halo = ring();
    const height = halo.group.position.y;
    const tilt = halo.group.rotation.z;
    halo.align(height - 0.27, true, 0.5);
    const halfway = halo.group.rotation.z;
    expect(halfway).toBeLessThan(tilt);
    expect(halo.group.position.y).toBeCloseTo(height - 0.135);
    halo.align(height - 0.27, true, 1);
    expect(halo.group.rotation.z).toBeLessThan(halfway);
    halo.align(height, false, 1);
    expect(halo.group.rotation.z).toBeCloseTo(tilt);
    expect(halo.group.position.y).toBeCloseTo(height);
    halo.dispose();
  });

  it('turns the lights around the golem', () => {
    const halo = ring();
    halo.setSparks([job('a')]);
    run(halo);
    const before = light(halo, 'a')?.clone();
    run(halo, { real: 0 });
    expect(light(halo, 'a')?.distanceTo(before!)).toBeGreaterThan(0.5);
  });

  it('shows the jobs without turning them to an owner who wants less motion', () => {
    const halo = ring();
    halo.hide();
    halo.setSparks([job('a'), job('b')]);
    // The first light is the one that leaves: it kept the golem company without any job.
    const core = halo.group.children.filter((part) => part.type === 'Group')[1]?.children[0];
    run(halo, { spin: 0 });
    expect(core?.scale.x).toBeGreaterThan(0.08);
    const before = light(halo, 'a')?.clone();
    run(halo, { spin: 0 });
    expect(light(halo, 'a')?.distanceTo(before!)).toBeLessThan(0.01);
  });

  it('lets go of the light of a job that ended', () => {
    const halo = ring();
    halo.setSparks([job('a'), job('b')]);
    run(halo);
    const crowded = halo.group.children.length;
    halo.setSparks([job('b')]);
    run(halo);
    expect(halo.group.children.length).toBeLessThan(crowded);
    halo.dispose();
  });
});
