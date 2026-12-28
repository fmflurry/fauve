import { MeshBasicMaterial, OneFactor, ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { asLight, coveringLight } from './palette';

describe('asLight', () => {
  it('writes how much of the page a light covers, last of all', () => {
    const shader = coveringLight('void main() {\n  if (a) { b(); }\n  gl_FragColor = c;\n}\n');
    expect(shader.indexOf('gl_FragColor.a =')).toBeGreaterThan(shader.indexOf('gl_FragColor = c;'));
    expect(shader.trimEnd().endsWith('}')).toBe(true);
  });

  it('adds its alpha to the canvas, for any material', () => {
    for (const material of [new MeshBasicMaterial(), new ShaderMaterial()]) {
      const light = asLight(material);
      expect([light.blendSrcAlpha, light.blendDstAlpha]).toEqual([OneFactor, OneFactor]);
      const shader = { fragmentShader: 'void main() {\n}' };
      light.onBeforeCompile(shader as never, null as never);
      expect(shader.fragmentShader).toContain('gl_FragColor.a =');
    }
  });
});
