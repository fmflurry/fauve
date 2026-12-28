import type { SigilKind, StoneKind } from '@fauve/shared';
import { sigilPaths } from '../sigils';
import { Color, CustomBlending, OneFactor, type Material } from 'three';

export type StoneRecipe = {
  /** Fine grain, 0 to 1. */
  readonly speckle: number;
  /** Horizontal sediment bands, 0 to 1. */
  readonly strata: number;
  /** Bright veins, 0 to 1. */
  readonly vein: number;
  /** Pits, 0 to 1. */
  readonly pores: number;
  readonly roughness: number;
  /** Multiplies the color the owner picked. */
  readonly shade: number;
  readonly relief: number;
  /** 0 is raw stone, 1 is glass: how clean its face is, and how much of the room it shows. */
  readonly polish: number;
};

export const stoneRecipes: Record<StoneKind, StoneRecipe> = {
  granite: {
    speckle: 0.75,
    strata: 0,
    vein: 0,
    pores: 0.15,
    roughness: 0.82,
    shade: 1,
    relief: 1,
    polish: 0,
  },
  sandstone: {
    speckle: 0.35,
    strata: 0.85,
    vein: 0,
    pores: 0.1,
    roughness: 0.92,
    shade: 1.08,
    relief: 0.8,
    polish: 0,
  },
  basalt: {
    speckle: 0.25,
    strata: 0,
    vein: 0,
    pores: 0.9,
    roughness: 0.88,
    shade: 0.5,
    relief: 1.25,
    polish: 0,
  },
  marble: {
    speckle: 0.05,
    strata: 0,
    vein: 0.9,
    pores: 0,
    roughness: 0.32,
    shade: 1.3,
    relief: 0.35,
    polish: 0.6,
  },
  obsidian: {
    speckle: 0,
    strata: 0,
    vein: 0,
    pores: 0,
    roughness: 0.1,
    shade: 0.035,
    relief: 0.12,
    polish: 1,
  },
};

/** The core of a light: hotter than its color, orange turns gold, and never quite white. */
export function lightCore(color: Color, white: number): Color {
  return new Color(color.r ** 0.45, color.g ** 0.45, color.b ** 0.45).lerp(
    new Color('#ffffff'),
    white,
  );
}

/**
 * Adds light to what is behind it. Where the canvas is empty, the light covers the page by as much as
 * it shines: some screens drop a color that comes with no alpha, and the ring stopped at the golem.
 */
export function asLight<T extends Material>(material: T): T {
  material.transparent = true;
  material.depthWrite = false;
  material.blending = CustomBlending;
  material.blendSrc = OneFactor;
  material.blendDst = OneFactor;
  material.blendSrcAlpha = OneFactor;
  material.blendDstAlpha = OneFactor;
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = coveringLight(shader.fragmentShader);
  };
  return material;
}

/** The alpha of a light is its brightest channel, once the color is the one of the screen. */
export function coveringLight(shader: string): string {
  const end = shader.lastIndexOf('}');
  const alpha = 'gl_FragColor.a = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b));';
  return `${shader.slice(0, end)}${alpha}\n${shader.slice(end)}`;
}

const line = 13;

/** The mark carved in the belly, drawn once: red is the groove, green its halo. */
export function drawSigil(kind: SigilKind, size = 256): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const pen = canvas.getContext('2d');
  if (pen === null || kind === 'none') {
    return canvas;
  }
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, size, size);
  pen.translate(size / 2, size / 2);
  pen.scale(size / 200, size / 200);
  pen.lineCap = 'round';
  pen.lineJoin = 'round';
  pen.globalCompositeOperation = 'lighter';
  const strokes = sigilPath(kind);
  pen.filter = `blur(${size / 22}px)`;
  pen.strokeStyle = '#00d000';
  pen.lineWidth = line * 1.5;
  pen.stroke(strokes);
  pen.stroke(strokes);
  pen.filter = `blur(${size / 170}px)`;
  pen.strokeStyle = '#ff0000';
  pen.lineWidth = line;
  pen.stroke(strokes);
  return canvas;
}

export function sigilPath(kind: SigilKind): Path2D {
  return new Path2D(sigilPaths[kind]);
}
