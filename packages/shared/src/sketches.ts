import { z } from 'zod';
import { mentionedNames } from './mentions.js';
import { diagramSourceMaxLength } from './ui-spec.js';
import { isVisibleLine, isVisibleText, stripHiddenText } from './hidden-text.js';

export const sketchModes = ['cards', 'diagram'] as const;
export type SketchMode = (typeof sketchModes)[number];

export const sketchTitleMaxLength = 60;
export const sketchNoteMaxLength = 500;
export const sketchImageMaxLength = 8_000_000;
export const sketchesMax = 200;
export const sketchStrokesMax = 4000;
export const sketchStrokePointsMax = 20_000;
export const sketchPointsMax = 150_000;
export const sketchPageMaxSize = 8000;
export const sketchWorldMax = 1_000_000;
export const sketchShapesMax = 2000;
export const sketchTextMaxLength = 500;
export const sketchShapeKinds = ['rect', 'ellipse', 'line', 'arrow', 'text'] as const;
export type SketchShapeKind = (typeof sketchShapeKinds)[number];
export const sketchTagsMax = 3;

const tagPrefix = 'sketch/';

export const pendingDoneFailed = z.enum(['pending', 'done', 'failed']);

const id = z.string().min(1).max(100);
const instant = z.iso.datetime({ offset: true });

const title = z
  .string()
  .overwrite(stripHiddenText)
  .trim()
  .min(1)
  .max(sketchTitleMaxLength)
  .refine(isVisibleLine, 'hidden character');

const note = z
  .string()
  .overwrite(stripHiddenText)
  .trim()
  .max(sketchNoteMaxLength)
  .refine(isVisibleText, 'hidden character');

const coordinate = z.number().min(-sketchWorldMax).max(sketchWorldMax);

const point = z.tuple([coordinate, coordinate, z.number().min(0.1).max(40)]);

const colour = z.string().regex(/^#[0-9a-f]{6}$/i);

const strokeSchema = z.object({
  colour,
  erase: z.boolean(),
  points: z.array(point).min(1).max(sketchStrokePointsMax),
});

const spot = z.tuple([coordinate, coordinate]);

const boxShape = z.object({
  kind: z.enum(['rect', 'ellipse', 'line', 'arrow']),
  colour,
  width: z.number().min(0.5).max(40),
  from: spot,
  to: spot,
});

const textShape = z.object({
  kind: z.literal('text'),
  colour,
  size: z.number().min(6).max(200),
  from: spot,
  text: z
    .string()
    .overwrite(stripHiddenText)
    .min(1)
    .max(sketchTextMaxLength)
    .refine(isVisibleText, 'hidden character'),
});

const shapeSchema = z.discriminatedUnion('kind', [boxShape, textShape]);

const inkSchema = z
  .object({
    width: z.number().min(0).max(sketchPageMaxSize),
    height: z.number().min(0).max(sketchPageMaxSize),
    strokes: z.array(strokeSchema).max(sketchStrokesMax),
    shapes: z.array(shapeSchema).max(sketchShapesMax).optional(),
  })
  .refine(
    (ink) =>
      ink.strokes.reduce((total, stroke) => total + stroke.points.length, 0) <= sketchPointsMax,
    'too many points',
  );

const imagePng = z
  .string()
  .min(1)
  .max(sketchImageMaxLength)
  .refine((value) => /^[A-Za-z0-9+/]+={0,2}$/.test(value), 'base64');

const sketchSummarySchema = z.object({
  id,
  title: z.string().min(1).max(sketchTitleMaxLength),
  boardId: id.nullable(),
  boardName: z.string().nullable(),
  cardId: id.nullable(),
  cardTitle: z.string().nullable(),
  screenshotId: id.nullable(),
  mode: z.enum(sketchModes).nullable(),
  golemId: id.nullable(),
  diagram: z.string().max(diagramSourceMaxLength),
  diagramStatus: pendingDoneFailed.nullish(),
  diagramError: z.string().nullish(),
  createdAt: instant,
  updatedAt: instant,
});

const sketchSchema = sketchSummarySchema.extend({
  ink: inkSchema,
  baseScreenshotId: id.nullable(),
});

const sketchListSchema = z.object({ sketches: z.array(sketchSummarySchema).max(sketchesMax) });

const createSketchRequestSchema = z.strictObject({
  title,
  boardId: id.nullable().optional(),
  cardId: id.nullable().optional(),
  ink: inkSchema,
  imagePng,
});

const updateSketchRequestSchema = z
  .strictObject({
    title: title.optional(),
    boardId: id.nullable().optional(),
    cardId: id.nullable().optional(),
    ink: inkSchema.optional(),
    imagePng: imagePng.optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, 'empty patch')
  .refine(
    (patch) => (patch.ink === undefined) === (patch.imagePng === undefined),
    'ink and picture',
  );

const sendSketchRequestSchema = z.strictObject({
  golemId: id,
  mode: z.enum(sketchModes),
  note: note.optional(),
});

export type SketchStroke = z.infer<typeof strokeSchema>;
export type SketchShape = z.infer<typeof shapeSchema>;
export type SketchInk = z.infer<typeof inkSchema>;
export type SketchSummary = z.infer<typeof sketchSummarySchema>;
export type SketchDiagramStatus = NonNullable<SketchSummary['diagramStatus']>;
export type Sketch = z.infer<typeof sketchSchema>;
export type CreateSketchRequest = z.infer<typeof createSketchRequestSchema>;
export type UpdateSketchRequest = z.infer<typeof updateSketchRequestSchema>;
export type SendSketchRequest = z.infer<typeof sendSketchRequestSchema>;

export const emptyInk: SketchInk = { width: 0, height: 0, strokes: [] };

export const parseSketch = (value: unknown) => sketchSchema.safeParse(value);
export const parseSketchInk = (value: unknown) => inkSchema.safeParse(value);
export const parseSketchList = (value: unknown) => sketchListSchema.safeParse(value);
export const parseCreateSketchRequest = (value: unknown) =>
  createSketchRequestSchema.safeParse(value);
export const parseUpdateSketchRequest = (value: unknown) =>
  updateSketchRequestSchema.safeParse(value);
export const parseSendSketchRequest = (value: unknown) => sendSketchRequestSchema.safeParse(value);

export function sketchTag(sketchTitle: string): string {
  return `@${tagPrefix}${sketchTitle}`;
}

export function sketchTagName(sketchTitle: string): string {
  return `${tagPrefix}${sketchTitle}`;
}

export function taggedSketchTitles(text: string, titles: readonly string[]): string[] {
  return mentionedNames(text, titles.map(sketchTagName)).map((name) =>
    name.slice(tagPrefix.length),
  );
}
