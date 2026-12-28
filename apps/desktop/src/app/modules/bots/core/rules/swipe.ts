export const swipeSlopPx = 10;
export const backEdgePx = 24;
export const backShare = 0.35;
export const backFlickPxPerMs = 0.5;
export const backFlickMinPx = 40;
export const replyDistancePx = 64;
export const replyMaxPx = 88;

export type SwipeKind = 'back' | 'reply';

export type SwipeTrack = {
  readonly kind: SwipeKind;
  readonly startX: number;
  readonly startY: number;
  readonly startedAt: number;
  readonly state: 'pending' | 'swiping' | 'dropped';
  readonly dx: number;
};

export function beginSwipe(
  point: { readonly x: number; readonly y: number; readonly at: number },
  from: { readonly edgeOffset: number; readonly onMessage: boolean },
): SwipeTrack | null {
  const kind: SwipeKind | null =
    from.edgeOffset >= 0 && from.edgeOffset <= backEdgePx
      ? 'back'
      : from.onMessage
        ? 'reply'
        : null;
  if (kind === null) {
    return null;
  }
  return { kind, startX: point.x, startY: point.y, startedAt: point.at, state: 'pending', dx: 0 };
}

export function moveSwipe(track: SwipeTrack, x: number, y: number): SwipeTrack {
  if (track.state === 'dropped') {
    return track;
  }
  const dx = x - track.startX;
  const dy = y - track.startY;
  if (track.state === 'pending') {
    if (Math.abs(dx) < swipeSlopPx && Math.abs(dy) < swipeSlopPx) {
      return track;
    }
    if (dx <= 0 || Math.abs(dy) >= Math.abs(dx)) {
      return { ...track, state: 'dropped', dx: 0 };
    }
  }
  return { ...track, state: 'swiping', dx: Math.max(0, dx) };
}

export function swipeOffset(track: SwipeTrack): number {
  if (track.state !== 'swiping') {
    return 0;
  }
  if (track.kind === 'back') {
    return track.dx;
  }
  return track.dx <= replyMaxPx ? track.dx : replyMaxPx + (track.dx - replyMaxPx) * 0.15;
}

export function replyReady(track: SwipeTrack): boolean {
  return track.kind === 'reply' && track.state === 'swiping' && track.dx >= replyDistancePx;
}

export function endSwipe(track: SwipeTrack, at: number, width: number): SwipeKind | null {
  if (track.state !== 'swiping') {
    return null;
  }
  if (track.kind === 'reply') {
    return replyReady(track) ? 'reply' : null;
  }
  const elapsed = Math.max(1, at - track.startedAt);
  const far = width > 0 && track.dx >= width * backShare;
  const flick = track.dx >= backFlickMinPx && track.dx / elapsed >= backFlickPxPerMs;
  return far || flick ? 'back' : null;
}
