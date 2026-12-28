import { afterEach, describe, expect, it, vi } from 'vitest';
import { openInDefaultApp, openInNewTab } from './attachment-open';

type ShellInvoke = (
  command: string,
  body: Uint8Array,
  options: { readonly headers: Record<string, string> },
) => Promise<unknown>;

function tauriShell(invoke: ShellInvoke): void {
  Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
}

describe('openInDefaultApp', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  });

  it('hands the bytes to the shell under the name and extension they open with', async () => {
    const invoke = vi.fn<ShellInvoke>(async () => undefined);
    tauriShell(invoke);
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' });

    expect(await openInDefaultApp({ name: 'Rapport T3 — final', kind: 'file' }, pdf, 'open')).toBe(
      'opened',
    );

    const [command, body, options] = invoke.mock.calls[0] ?? [];
    expect(command).toBe('attachment_open');
    expect(new TextDecoder().decode(body)).toBe('%PDF-1.7');
    expect(options?.headers).toEqual({
      'x-file-name': encodeURIComponent('Rapport T3 — final.pdf'),
      'x-open-action': 'open',
    });
  });

  it('names a page and a picture by their kind, and reveals when asked', async () => {
    const invoke = vi.fn<ShellInvoke>(async () => undefined);
    tauriShell(invoke);
    await openInDefaultApp(
      { name: 'Report', kind: 'html' },
      new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      'open',
    );
    await openInDefaultApp(
      { name: 'chart', kind: 'image' },
      new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' }),
      'reveal',
    );
    expect(invoke.mock.calls.map(([, , options]) => options.headers)).toEqual([
      { 'x-file-name': 'Report.html', 'x-open-action': 'open' },
      { 'x-file-name': 'chart.png', 'x-open-action': 'reveal' },
    ]);
  });

  it('says a program was refused, and any other error failed', async () => {
    tauriShell(async () => Promise.reject('refused'));
    const exe = new Blob(['MZ'], { type: 'application/octet-stream' });
    expect(await openInDefaultApp({ name: 'setup.exe', kind: 'file' }, exe, 'open')).toBe(
      'refused',
    );
    tauriShell(async () => Promise.reject('failed'));
    expect(await openInDefaultApp({ name: 'a.pdf', kind: 'file' }, exe, 'open')).toBe('failed');
    tauriShell(async () => Promise.reject(new Error('boom')));
    expect(await openInDefaultApp({ name: 'a.pdf', kind: 'file' }, exe, 'open')).toBe('failed');
  });
});

describe('openInNewTab', () => {
  it('opens the address in a new tab with no opener and no referrer', () => {
    const open = vi.fn<typeof window.open>(() => null);
    openInNewTab('https://gw.example/v1/attachments/a?token=b', open);
    expect(open).toHaveBeenCalledWith(
      'https://gw.example/v1/attachments/a?token=b',
      '_blank',
      'noopener,noreferrer',
    );
  });
});
