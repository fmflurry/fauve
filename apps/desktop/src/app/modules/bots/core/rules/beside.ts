export type Box = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

type Size = { readonly width: number; readonly height: number };

const gap = 14;
const edge = 12;

/** Where a panel goes to stand beside a box: at its right, else at its left, inside the window. */
export function beside(
  box: Box,
  panel: Size,
  room: Size,
): { readonly left: number; readonly top: number } {
  const right = box.right + gap;
  const left = right + panel.width + edge <= room.width ? right : box.left - gap - panel.width;
  const inside = (at: number, size: number, space: number): number =>
    Math.max(edge, Math.min(at, space - size - edge));
  return {
    left: inside(left, panel.width, room.width),
    top: inside(box.top, panel.height, room.height),
  };
}
