function safeEnd(text: string, end: number): number {
  return end > 0 && end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))
    ? end - 1
    : end;
}

function safeStart(text: string, start: number): number {
  return start > 0 && start < text.length && /[\uDC00-\uDFFF]/.test(text.charAt(start))
    ? start + 1
    : start;
}

export function leftOutMark(count: number): string {
  return `\n\n[… ${count} characters left out by the gateway to fit this message …]\n\n`;
}

export function fitPrompt(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const room = Math.max(max - leftOutMark(text.length).length, 0);
  const headEnd = safeEnd(text, Math.floor(room / 2));
  const tailStart = safeStart(text, text.length - (room - headEnd));
  return `${text.slice(0, headEnd)}${leftOutMark(tailStart - headEnd)}${text.slice(tailStart)}`;
}

const fenceLine = /^[ \t]*(`{3,}|~{3,})[^\n]*$/;
const fenceCarryMax = 200;

function openFence(part: string): { readonly line: string; readonly marker: string } | null {
  let open: { line: string; marker: string } | null = null;
  for (const line of part.split('\n')) {
    const match = fenceLine.exec(line);
    if (match === null) {
      continue;
    }
    const marker = match[1] ?? '```';
    if (open === null) {
      open = { line: line.trimStart(), marker };
    } else if (marker.startsWith(open.marker.charAt(0)) && marker.length >= open.marker.length) {
      open = null;
    }
  }
  return open;
}

function cutAt(text: string, max: number): number {
  const window = text.slice(0, max + 1);
  const floor = Math.floor(max / 2);
  for (const separator of ['\n\n', '\n', ' ']) {
    const at = window.lastIndexOf(separator, max - separator.length);
    if (at >= floor) {
      return at + separator.length;
    }
  }
  return safeEnd(text, max);
}

export function splitText(text: string, max: number): string[] {
  if (text.length <= max) {
    return [text];
  }
  const parts: string[] = [];
  let rest = text;
  const reserve = 8;
  while (rest.length > max) {
    const end = cutAt(rest, Math.max(max - reserve, 2));
    let part = rest.slice(0, end).trimEnd();
    rest = rest.slice(end).replace(/^\n+/, '');
    const fence = openFence(part);
    if (
      fence !== null &&
      fence.line.length <= fenceCarryMax &&
      fence.line.length + 1 < max / 2 &&
      part.length + 1 + fence.marker.length <= max
    ) {
      part = `${part}\n${fence.marker}`;
      rest = `${fence.line}\n${rest}`;
    }
    if (part.length > 0) {
      parts.push(part);
    }
  }
  if (rest.length > 0) {
    parts.push(rest);
  }
  return parts;
}
