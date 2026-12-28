export const textPreviewMaxBytes = 1_000_000;

export const markdownPreviewMaxBytes = 200_000;

export type TextView = {
  readonly format: 'markdown' | 'text';
  readonly text: string;
};

export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) {
    return null;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function nameExtension(name: string): string | undefined {
  return /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase();
}

export function textFormat(name: string): TextView['format'] {
  const extension = nameExtension(name);
  return extension === undefined || extension === 'md' || extension === 'markdown'
    ? 'markdown'
    : 'text';
}

export function textView(name: string, bytes: Uint8Array): TextView | null {
  const text = decodeText(bytes);
  if (text === null) {
    return null;
  }
  return { format: bytes.length > markdownPreviewMaxBytes ? 'text' : textFormat(name), text };
}
