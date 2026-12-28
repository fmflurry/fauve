import { BufferGeometry, Color, Material, Mesh, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Handset } from './handset';

const ear = { at: new Vector3(1, 0.4, 0.3), turn: new Vector3(0, 0, 0.2) };
const off = { at: new Vector3(1.4, -0.4, 0.6), turn: new Vector3() };
const beat = { time: 1, shown: 1, near: 1, ringing: 0, sound: 0, level: 0.5 };

describe('Handset', () => {
  const make = () => new Handset(new Color('#ff9a3c'), ear, off, new Vector3(0.6, -0.5, 0.4));

  it('is not drawn while nobody calls', () => {
    const handset = make();
    handset.update({ ...beat, shown: 0 });
    expect(handset.group.visible).toBe(false);
    handset.update(beat);
    expect(handset.group.visible).toBe(true);
  });

  it('has its handle where the hand goes, at the ear or held off', () => {
    const handset = make();
    expect(handset.grip(1, new Vector3())).toEqual(ear.at);
    expect(handset.grip(0, new Vector3())).toEqual(off.at);
  });

  it('gives every part back to the graphics card', () => {
    const handset = make();
    const parts = new Set<BufferGeometry | Material>();
    handset.group.traverse((part) => {
      if (part instanceof Mesh) {
        parts.add(part.geometry as BufferGeometry);
        parts.add(part.material as Material);
      }
    });
    const freed = [...parts].map((part) => vi.spyOn(part, 'dispose'));
    handset.dispose();
    freed.forEach((dispose) => expect(dispose).toHaveBeenCalled());
  });
});
