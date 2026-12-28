export interface ViewportReading {
  readonly height: number;
  readonly tallest: number;
  readonly pageHeight: number;
  readonly offsetTop: number;
  readonly scale: number;
  readonly scrollY: number;
}

export interface ViewportRepair {
  readonly scroll: boolean;
  readonly remeasure: boolean;
}

const slackPx = 4;

export function viewportRepair(reading: ViewportReading): ViewportRepair {
  if (reading.scale > 1.01) {
    return { scroll: false, remeasure: false };
  }
  const fits = reading.pageHeight - reading.tallest <= slackPx;
  return {
    scroll: fits && (reading.scrollY >= 1 || reading.offsetTop >= 1),
    remeasure: reading.tallest - reading.height > slackPx,
  };
}

export interface VisualReading {
  readonly layoutHeight: number;
  readonly offsetTop: number;
  readonly height: number;
  readonly scale: number;
}

export interface VisualFrame {
  readonly top: number;
  readonly height: number;
  readonly keyboard: number;
}

export function visualFrame(reading: VisualReading): VisualFrame | null {
  if (reading.scale > 1.01 || reading.height <= 0 || reading.layoutHeight <= 0) {
    return null;
  }
  const top = Math.max(0, Math.round(reading.offsetTop));
  const height = Math.min(Math.round(reading.height), reading.layoutHeight);
  const keyboard = Math.max(0, reading.layoutHeight - top - height);
  return { top, height, keyboard: keyboard <= slackPx ? 0 : keyboard };
}
