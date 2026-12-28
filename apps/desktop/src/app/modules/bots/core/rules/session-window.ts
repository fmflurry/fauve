export const maxScrollHeight = 8_000_000;
export const sessionPageSize = 200;
export const sessionPagesKept = 24;

export type WindowInput = {
  readonly scrollTop: number;
  readonly viewport: number;
  readonly rowHeight: number;
  readonly total: number;
  readonly open: number | null;
  readonly detail: number;
  readonly overscan: number;
};

export type SessionWindow = {
  readonly first: number;
  readonly last: number;
  readonly top: number;
  readonly height: number;
};

function extra(input: Pick<WindowInput, 'open' | 'detail'>): number {
  return input.open === null ? 0 : input.detail;
}

export function rowTop(index: number, input: WindowInput): number {
  const below = input.open !== null && index > input.open ? input.detail : 0;
  return index * input.rowHeight + below;
}

export function rowAt(y: number, input: WindowInput): number {
  const { rowHeight, open, detail } = input;
  if (open === null || y < (open + 1) * rowHeight) {
    return Math.floor(y / rowHeight);
  }
  if (y < (open + 1) * rowHeight + detail) {
    return open;
  }
  return Math.floor((y - detail) / rowHeight);
}

export function sessionWindow(input: WindowInput): SessionWindow {
  const { scrollTop, viewport, rowHeight, total, overscan } = input;
  if (total === 0 || rowHeight <= 0) {
    return { first: 0, last: 0, top: 0, height: 0 };
  }
  const full = total * rowHeight + extra(input);
  const height = Math.min(full, maxScrollHeight);
  const scale = height > viewport && full > height ? (full - viewport) / (height - viewport) : 1;
  const scroll = Math.max(0, Math.min(scrollTop, Math.max(0, height - viewport)));
  const virtual = scroll * scale;
  const inView = rowAt(virtual, input);
  const first = Math.max(0, Math.min(total - 1, inView - overscan));
  const last = Math.min(total, inView + Math.ceil(viewport / rowHeight) + 1 + overscan);
  const top = scroll - (virtual - rowTop(first, input));
  return { first, last, top: Math.max(0, top), height };
}

export function pagesFor(first: number, last: number, size = sessionPageSize): number[] {
  if (last <= first) {
    return [];
  }
  const pages: number[] = [];
  for (let page = Math.floor(first / size); page <= Math.floor((last - 1) / size); page += 1) {
    pages.push(page);
  }
  return pages;
}

export function pagesToDrop(
  loaded: Iterable<number>,
  center: number,
  kept = sessionPagesKept,
): number[] {
  const pages = [...loaded].sort((a, b) => Math.abs(b - center) - Math.abs(a - center) || b - a);
  return pages.slice(0, Math.max(0, pages.length - kept));
}
