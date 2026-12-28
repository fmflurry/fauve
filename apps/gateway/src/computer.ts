export type PointerAction =
  | { kind: 'screenshot' }
  | { kind: 'mouse_move'; x: number; y: number }
  | { kind: 'mouse_click'; x: number; y: number; button: 'left' | 'right' }
  | { kind: 'key_press'; key: string }
  | { kind: 'key_type'; text: string };

export type ComputerDriver = {
  perform(action: PointerAction): Promise<Buffer>;
};

export const samplePng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export function canUseComputer(platform: string | null | undefined): boolean {
  return platform === 'host' || platform === 'darwin' || platform === 'linux';
}

export const maxScreenshotBytes = 4_000_000;

export function decodeScreenshotPng(value: string): Buffer | null {
  if (value.length === 0 || value.length > 8_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < 8 || bytes.length > maxScreenshotBytes) {
    return null;
  }
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return null;
  }
  return bytes;
}

export function createMemoryComputerDriver(): ComputerDriver & { readonly calls: PointerAction[] } {
  const calls: PointerAction[] = [];
  return {
    calls,
    async perform(action) {
      calls.push(action);
      return samplePng;
    },
  };
}
