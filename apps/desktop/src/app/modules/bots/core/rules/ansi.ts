export type AnsiStyle = {
  readonly fg: string | null;
  readonly bg: string | null;
  readonly bold: boolean;
  readonly dim: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly inverse: boolean;
};

export type AnsiRun = { readonly text: string; readonly style: AnsiStyle };
export type AnsiLine = readonly AnsiRun[];

const plain: AnsiStyle = {
  fg: null,
  bg: null,
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  inverse: false,
};

export const ansiPalette = [
  '#3b3b42',
  '#ff6b6b',
  '#3dbe7a',
  '#e0a83c',
  '#6aa7ff',
  '#c38bff',
  '#4fd1c5',
  '#d4d4d8',
  '#6b6b75',
  '#ff8f8f',
  '#6ee7a0',
  '#f5c76a',
  '#93c0ff',
  '#d9b0ff',
  '#7fe7dc',
  '#ffffff',
] as const;

function color256(index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index > 255) {
    return null;
  }
  if (index < 16) {
    return ansiPalette[index] ?? null;
  }
  if (index >= 232) {
    const level = 8 + (index - 232) * 10;
    return rgb(level, level, level);
  }
  const cube = index - 16;
  const step = (value: number): number => (value === 0 ? 0 : 55 + value * 40);
  return rgb(step(Math.floor(cube / 36)), step(Math.floor(cube / 6) % 6), step(cube % 6));
}

function rgb(r: number, g: number, b: number): string | null {
  if ([r, g, b].some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
    return null;
  }
  return `rgb(${r}, ${g}, ${b})`;
}

export function applySgr(style: AnsiStyle, params: readonly number[]): AnsiStyle {
  let next = { ...style };
  const codes = params.length === 0 ? [0] : params;
  for (let at = 0; at < codes.length; at += 1) {
    const code = codes[at] ?? 0;
    if (code === 0) {
      next = { ...plain };
    } else if (code === 1) {
      next.bold = true;
    } else if (code === 2) {
      next.dim = true;
    } else if (code === 3) {
      next.italic = true;
    } else if (code === 4) {
      next.underline = true;
    } else if (code === 7) {
      next.inverse = true;
    } else if (code === 22) {
      next.bold = false;
      next.dim = false;
    } else if (code === 23) {
      next.italic = false;
    } else if (code === 24) {
      next.underline = false;
    } else if (code === 27) {
      next.inverse = false;
    } else if (code >= 30 && code <= 37) {
      next.fg = ansiPalette[code - 30] ?? null;
    } else if (code >= 90 && code <= 97) {
      next.fg = ansiPalette[code - 90 + 8] ?? null;
    } else if (code === 39) {
      next.fg = null;
    } else if (code >= 40 && code <= 47) {
      next.bg = ansiPalette[code - 40] ?? null;
    } else if (code >= 100 && code <= 107) {
      next.bg = ansiPalette[code - 100 + 8] ?? null;
    } else if (code === 49) {
      next.bg = null;
    } else if (code === 38 || code === 48) {
      const mode = codes[at + 1];
      let value: string | null = null;
      if (mode === 5) {
        value = color256(codes[at + 2] ?? -1);
        at += 2;
      } else if (mode === 2) {
        value = rgb(codes[at + 2] ?? -1, codes[at + 3] ?? -1, codes[at + 4] ?? -1);
        at += 4;
      }
      if (code === 38) {
        next.fg = value;
      } else {
        next.bg = value;
      }
    }
  }
  return next;
}

const esc = String.fromCharCode(27);
const sgrPattern = new RegExp(`${esc}\\[([0-9;:]*)m`, 'g');

export function parseAnsi(text: string): AnsiLine[] {
  let style: AnsiStyle = plain;
  return text.split('\n').map((line) => {
    const runs: AnsiRun[] = [];
    let last = 0;
    const push = (part: string): void => {
      const clean = part.replaceAll(esc, '');
      if (clean.length > 0) {
        runs.push({ text: clean, style });
      }
    };
    for (const match of line.matchAll(sgrPattern)) {
      push(line.slice(last, match.index));
      const params = (match[1] ?? '')
        .split(/[;:]/)
        .filter((part) => part.length > 0)
        .map(Number);
      style = applySgr(style, params);
      last = (match.index ?? 0) + match[0].length;
    }
    push(line.slice(last));
    return runs;
  });
}

export function runStyle(style: AnsiStyle): Record<string, string> {
  const fg = style.inverse ? (style.bg ?? 'var(--term-bg)') : style.fg;
  const bg = style.inverse ? (style.fg ?? 'var(--term-fg)') : style.bg;
  const css: Record<string, string> = {};
  if (fg !== null) {
    css['color'] = fg;
  }
  if (bg !== null) {
    css['background-color'] = bg;
  }
  if (style.bold) {
    css['font-weight'] = '700';
  }
  if (style.dim) {
    css['opacity'] = '0.65';
  }
  if (style.italic) {
    css['font-style'] = 'italic';
  }
  if (style.underline) {
    css['text-decoration'] = 'underline';
  }
  return css;
}

export function stripAnsi(text: string): string {
  return text.replace(sgrPattern, '').replaceAll(esc, '');
}
