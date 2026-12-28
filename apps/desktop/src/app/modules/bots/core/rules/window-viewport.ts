import { browserViewportLimits } from '@fauve/shared';

export type WindowViewport = { readonly width: number; readonly height: number };

export function windowViewport(width: number, height: number): WindowViewport | null {
  if (!(width >= browserViewportLimits.minWidth) || !(height >= browserViewportLimits.minHeight)) {
    return null;
  }
  const scale = Math.min(
    1,
    browserViewportLimits.maxWidth / width,
    browserViewportLimits.maxHeight / height,
  );
  const fitted = { width: Math.round(width * scale), height: Math.round(height * scale) };
  if (
    !Number.isFinite(fitted.width) ||
    !Number.isFinite(fitted.height) ||
    fitted.width < browserViewportLimits.minWidth ||
    fitted.height < browserViewportLimits.minHeight
  ) {
    return null;
  }
  return fitted;
}
