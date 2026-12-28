import { LastingProviderError } from './provider-retry.js';

export const maxAcpLineBytes = 32 * 1024 * 1024;

const headBytes = 256;

export function spokenBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${Number((bytes / (1024 * 1024)).toFixed(2))} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} bytes`;
}

export class AcpLineTooLargeError extends LastingProviderError {
  constructor(
    readonly bytes: number,
    readonly limit: number,
  ) {
    super(
      `The agent's output line was too large (${spokenBytes(bytes)}, over the ${spokenBytes(limit)} limit)`,
    );
    this.name = 'AcpLineTooLargeError';
  }
}

export type DroppedLine = {
  readonly error: AcpLineTooLargeError;
  readonly id: number | string | null;
  readonly kind: 'response' | 'request' | 'notification' | 'unknown';
};

const headShape =
  /^\{\s*(?:"jsonrpc"\s*:\s*"2\.0"\s*,\s*)?"id"\s*:\s*(\d+|"(?:[^"\\]|\\.){0,64}")\s*,\s*"(result|error|method)"/;
const notificationShape = /^\{\s*(?:"jsonrpc"\s*:\s*"2\.0"\s*,\s*)?"method"\s*:/;

export function droppedLine(head: string, bytes: number, limit: number): DroppedLine {
  const error = new AcpLineTooLargeError(bytes, limit);
  const shaped = headShape.exec(head);
  if (shaped !== null) {
    const raw = shaped[1] ?? '';
    const id: number | string = raw.startsWith('"') ? (JSON.parse(raw) as string) : Number(raw);
    return { error, id, kind: shaped[2] === 'method' ? 'request' : 'response' };
  }
  return { error, id: null, kind: notificationShape.test(head) ? 'notification' : 'unknown' };
}

export class AcpLineReader {
  private pieces: Buffer[] = [];
  private size = 0;
  private dropping: { bytes: number; head: string } | null = null;

  constructor(
    private readonly limit: number,
    private readonly onLine: (line: Buffer) => void,
    private readonly onDropped: (dropped: DroppedLine) => void,
  ) {}

  push(chunk: Buffer): void {
    let start = 0;
    while (start <= chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      this.take(chunk.subarray(start, end));
      if (newline === -1) {
        return;
      }
      this.endLine();
      start = newline + 1;
    }
  }

  flush(): void {
    if (this.dropping !== null || this.size > 0) {
      this.endLine();
    }
  }

  private take(piece: Buffer): void {
    if (piece.length === 0) {
      return;
    }
    if (this.dropping !== null) {
      this.dropping.bytes += piece.length;
      return;
    }
    if (this.size + piece.length > this.limit) {
      this.dropping = { bytes: this.size + piece.length, head: this.head(piece) };
      this.pieces = [];
      this.size = 0;
      return;
    }
    this.pieces.push(piece);
    this.size += piece.length;
  }

  private head(last: Buffer): string {
    const parts: Buffer[] = [];
    let left = headBytes;
    for (const piece of [...this.pieces, last]) {
      if (left <= 0) {
        break;
      }
      const part = piece.subarray(0, left);
      parts.push(part);
      left -= part.length;
    }
    return Buffer.concat(parts).toString('utf8');
  }

  private endLine(): void {
    if (this.dropping !== null) {
      const { bytes, head } = this.dropping;
      this.dropping = null;
      this.onDropped(droppedLine(head, bytes, this.limit));
      return;
    }
    const line =
      this.pieces.length === 1 ? (this.pieces[0] as Buffer) : Buffer.concat(this.pieces, this.size);
    this.pieces = [];
    this.size = 0;
    this.onLine(line);
  }
}
