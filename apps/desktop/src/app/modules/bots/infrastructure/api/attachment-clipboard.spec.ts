import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyAttachment } from './attachment-clipboard';

type Written = Readonly<Record<string, Blob>>;

function browserClipboard(refuse?: Error): { readonly written: Written[] } {
  const written: Written[] = [];
  class Item {
    constructor(readonly parts: Record<string, Blob | Promise<Blob>>) {}
  }
  vi.stubGlobal('ClipboardItem', Item);
  vi.stubGlobal('navigator', {
    clipboard: {
      write: async (items: readonly Item[]) => {
        if (refuse !== undefined) {
          throw refuse;
        }
        for (const item of items) {
          const entries = await Promise.all(
            Object.entries(item.parts).map(async ([type, part]) => [type, await part] as const),
          );
          written.push(Object.fromEntries(entries));
        }
      },
    },
  });
  return { written };
}

type ShellInvoke = (
  command: string,
  body: Uint8Array,
  options: { readonly headers: Record<string, string> },
) => Promise<unknown>;

function tauriShell(invoke: ShellInvoke): void {
  Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
});

describe('copyAttachment in a browser', () => {
  it('copies a PNG image as it is', async () => {
    const { written } = browserClipboard();
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    await expect(copyAttachment({ name: 'Wide', kind: 'image' }, png)).resolves.toBe('copied');
    expect(Object.keys(written[0] ?? {})).toEqual(['image/png']);
    expect(written[0]?.['image/png']).toBe(png);
  });

  it('draws any other image as a PNG, the one picture a browser clipboard takes', async () => {
    const { written } = browserClipboard();
    const bitmap = { width: 3, height: 2, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', async () => bitmap);
    const drawn: unknown[] = [];
    const png = new Blob(['png'], { type: 'image/png' });
    class Canvas {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext(): unknown {
        return { drawImage: (image: unknown) => drawn.push([image, this.width, this.height]) };
      }
      async convertToBlob(options: { type: string }): Promise<Blob> {
        return options.type === 'image/png' ? png : new Blob();
      }
    }
    vi.stubGlobal('OffscreenCanvas', Canvas);
    const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' });
    await expect(copyAttachment({ name: 'photo.jpg', kind: 'image' }, jpeg)).resolves.toBe(
      'copied',
    );
    expect(drawn).toEqual([[bitmap, 3, 2]]);
    expect(written[0]?.['image/png']).toBe(png);
    expect(bitmap.close).toHaveBeenCalled();
  });

  it('copies a page as rich content and as its source', async () => {
    const { written } = browserClipboard();
    const page = new Blob(['<h1>Rapport</h1>'], { type: 'text/html' });
    await expect(copyAttachment({ name: 'report.html', kind: 'html' }, page)).resolves.toBe(
      'copied',
    );
    expect(written[0]?.['text/html']?.type).toBe('text/html');
    await expect(written[0]?.['text/html']?.text()).resolves.toBe('<h1>Rapport</h1>');
    expect(written[0]?.['text/plain']?.type).toBe('text/plain');
    await expect(written[0]?.['text/plain']?.text()).resolves.toBe('<h1>Rapport</h1>');
  });

  it('copies a text file as its text', async () => {
    const { written } = browserClipboard();
    const handoff = new Blob(['# À lire\n'], { type: 'application/octet-stream' });
    await expect(copyAttachment({ name: 'handoff.md', kind: 'file' }, handoff)).resolves.toBe(
      'copied',
    );
    expect(Object.keys(written[0] ?? {})).toEqual(['text/plain']);
    await expect(written[0]?.['text/plain']?.text()).resolves.toBe('# À lire\n');
  });

  it('says a binary file cannot be copied, and writes nothing', async () => {
    const { written } = browserClipboard();
    const archive = new Blob([new Uint8Array([80, 75, 3, 4, 0, 0])]);
    await expect(copyAttachment({ name: 'site.zip', kind: 'file' }, archive)).resolves.toBe(
      'unsupported',
    );
    expect(written).toEqual([]);
  });

  it('says so when the browser has no clipboard for files, as on a plain http address', async () => {
    vi.stubGlobal('navigator', {});
    const png = new Blob(['png'], { type: 'image/png' });
    await expect(copyAttachment({ name: 'Wide', kind: 'image' }, png)).resolves.toBe('unsupported');
  });

  it('reports a copy the browser refused', async () => {
    browserClipboard(new DOMException('denied', 'NotAllowedError'));
    const png = new Blob(['png'], { type: 'image/png' });
    await expect(copyAttachment({ name: 'Wide', kind: 'image' }, png)).resolves.toBe('failed');
  });

  it('leaves no rejection unhandled when the browser refuses before it reads the file', async () => {
    browserClipboard(new DOMException('denied', 'NotAllowedError'));
    const archive = new Blob([new Uint8Array([80, 75, 3, 4, 0, 0])]);
    expect(['failed', 'unsupported']).toContain(
      await copyAttachment({ name: 'site.zip', kind: 'file' }, archive),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
});

describe('copyAttachment in the desktop shell', () => {
  it('hands the file itself to the shell, named with its type', async () => {
    const invoke = vi.fn<ShellInvoke>(async () => undefined);
    tauriShell(invoke);
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    await expect(copyAttachment({ name: 'Fiche été', kind: 'image' }, png)).resolves.toBe('copied');
    const [command, body, options] = invoke.mock.calls[0] ?? [];
    expect(command).toBe('clipboard_copy_file');
    expect([...(body ?? [])]).toEqual([137, 80, 78, 71]);
    expect(options?.headers).toEqual({
      'x-file-name': 'Fiche%20%C3%A9t%C3%A9.png',
      'x-file-kind': 'image',
    });
  });

  it('names a labelled text file .txt and a binary one as labelled', async () => {
    const invoke = vi.fn<ShellInvoke>(async () => undefined);
    tauriShell(invoke);
    await copyAttachment({ name: 'Notes', kind: 'file' }, new Blob(['bonjour']));
    await copyAttachment({ name: 'Archive', kind: 'file' }, new Blob([new Uint8Array([0, 1])]));
    const names = invoke.mock.calls.map(([, , options]) => options.headers['x-file-name']);
    expect(names).toEqual(['Notes.txt', 'Archive']);
  });

  it('copies the content instead on a shell that cannot hold a file', async () => {
    tauriShell(async () => {
      throw 'unsupported';
    });
    const { written } = browserClipboard();
    const page = new Blob(['<p>ok</p>'], { type: 'text/html' });
    await expect(copyAttachment({ name: 'report.html', kind: 'html' }, page)).resolves.toBe(
      'copied',
    );
    await expect(written[0]?.['text/plain']?.text()).resolves.toBe('<p>ok</p>');
  });

  it('reports a copy the shell could not make', async () => {
    tauriShell(async () => {
      throw 'The file could not be copied';
    });
    const { written } = browserClipboard();
    const png = new Blob(['png'], { type: 'image/png' });
    await expect(copyAttachment({ name: 'Wide', kind: 'image' }, png)).resolves.toBe('failed');
    expect(written).toEqual([]);
  });
});
