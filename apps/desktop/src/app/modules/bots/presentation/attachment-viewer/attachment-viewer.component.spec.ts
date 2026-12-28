import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MessageAttachment } from '@fauve/shared';
import { FakeHistory, settle } from '@/core/fake-history.testing';
import { historyHost } from '@/core/screen-history';
import type { CopyOutcome } from '@/modules/bots/core/rules/attachment-copy';
import { AttachmentViewer } from './attachment-viewer.component';

const file: MessageAttachment = {
  id: 'cccccccc-dddd-4eee-8fff-000000000000',
  token: '00000000000000000000000000000001',
  name: 'data.json',
  kind: 'file',
  size: 12,
};

@Component({
  imports: [AttachmentViewer],
  template: `
    @if (open()) {
      <fauve-attachment-viewer
        [file]="file()"
        [blob]="blob()"
        [url]="url()"
        [page]="null"
        size="12 B"
        [copyState]="copyState()"
        [downloadable]="downloadable()"
        (closed)="open.set(false)"
        (download)="downloads.set(downloads() + 1)"
        (copyFile)="copies.set(copies() + 1)"
      />
    }
  `,
})
class Host {
  readonly open = signal(true);
  readonly file = signal(file);
  readonly blob = signal<Blob | null | undefined>(undefined);
  readonly url = signal<string | null>(null);
  readonly downloads = signal(0);
  readonly copies = signal(0);
  readonly copyState = signal<CopyOutcome | null>(null);
  readonly downloadable = signal(true);
}

describe('AttachmentViewer', () => {
  function show(blob: Blob | null | undefined, name = file.name) {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const fixture = TestBed.createComponent(Host);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.componentInstance.file.set({ ...file, name });
    fixture.componentInstance.blob.set(blob);
    fixture.detectChanges();
    TestBed.tick();
    return { fixture, root: fixture.nativeElement as HTMLElement, opener };
  }

  const note = (root: HTMLElement): string | undefined =>
    root.querySelector('.viewer-note')?.textContent?.trim();

  const headButton = (root: HTMLElement, label: string): HTMLButtonElement | undefined =>
    [...root.querySelectorAll<HTMLButtonElement>('.viewer-head button')].find(
      (button) => button.textContent?.trim() === label,
    );

  it('closes on a back, and takes its entry back when closed in the app', async () => {
    const history = new FakeHistory();
    TestBed.configureTestingModule({ providers: [{ provide: historyHost, useValue: history }] });
    const { fixture, root } = show(new Blob(['{}'], { type: 'application/json' }));
    expect(history.entries).toHaveLength(2);
    await history.back();
    fixture.detectChanges();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(root.querySelector('.viewer')).toBeNull();

    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    expect(history.index).toBe(1);
    headButton(root, 'Close')?.click();
    fixture.detectChanges();
    await settle();
    expect(history.index).toBe(0);
  });

  it('says it is loading, then that a missing file is not available', () => {
    const { fixture, root } = show(undefined);
    expect(note(root)).toBe('Loading…');
    expect(document.activeElement?.textContent?.trim()).toBe('Close');
    fixture.componentInstance.blob.set(null);
    fixture.detectChanges();
    expect(note(root)).toBe('This file is not available.');
  });

  it('shows a named text file as plain lines', async () => {
    const { fixture, root } = show(new Blob(['{"a": "<b>1</b>"}']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.querySelector('pre.viewer-text')?.textContent).toBe('{"a": "<b>1</b>"}');
    });
    expect(root.querySelector('.rich')).toBeNull();
  });

  it('offers only the download for a file over the preview limit', async () => {
    const { fixture, root } = show(new Blob(['a'.repeat(1_000_001)]), 'big.md');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(note(root)).toContain('This file has no preview here.');
    });
    headButton(root, 'Download')?.click();
    expect(fixture.componentInstance.downloads()).toBe(1);
  });

  it('leaves Download out where the file has none, and keeps Copy and Close', () => {
    const { fixture, root } = show(new Blob(['png']), 'Image from the owner');
    fixture.componentInstance.file.set({ ...file, name: 'Image from the owner', kind: 'image' });
    fixture.componentInstance.url.set('blob:photo');
    fixture.componentInstance.downloadable.set(false);
    fixture.detectChanges();
    expect(headButton(root, 'Download')).toBeUndefined();
    expect(headButton(root, 'Copy')).toBeDefined();
    expect(headButton(root, 'Close')).toBeDefined();
    expect(
      root.querySelector('fauve-zoomable-image [role="img"]')?.getAttribute('aria-label'),
    ).toBe('Image from the owner, 100%');
  });

  it('asks for a copy of the file from its head, and says how the copy went', () => {
    const { fixture, root } = show(new Blob(['{}']));
    const copy = headButton(root, 'Copy');
    expect(copy?.getAttribute('aria-label')).toBe('Copy data.json');
    copy?.click();
    expect(fixture.componentInstance.copies()).toBe(1);

    fixture.componentInstance.copyState.set('copied');
    fixture.detectChanges();
    expect(headButton(root, 'Copied')?.getAttribute('aria-label')).toBe('Copied data.json');

    fixture.componentInstance.copyState.set('unsupported');
    fixture.detectChanges();
    expect(headButton(root, 'Can’t copy')?.getAttribute('title')).toBe(
      'This file cannot be copied here. Download it instead.',
    );
  });

  it('offers no copy of a file that is still on its way', () => {
    const { fixture, root } = show(undefined);
    expect(headButton(root, 'Copy')?.getAttribute('aria-disabled')).toBe('true');
    fixture.componentInstance.blob.set(new Blob(['{}']));
    fixture.detectChanges();
    expect(headButton(root, 'Copy')?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('shows an image in the zoomable stage, with its zoom toolbar', () => {
    const { fixture, root } = show(new Blob(['png']), 'Nod – fiche visuelle');
    fixture.componentInstance.file.set({ ...file, name: 'Nod – fiche visuelle', kind: 'image' });
    fixture.componentInstance.url.set('blob:nod');
    fixture.detectChanges();
    const stage = root.querySelector('fauve-zoomable-image [role="img"]');
    expect(stage?.getAttribute('aria-label')).toBe('Nod – fiche visuelle, 100%');
    expect(root.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Zoom');
    expect(document.activeElement?.textContent?.trim()).toBe('Close');
  });

  it('closes on Escape wherever focus is, and gives focus back', () => {
    const { fixture, root, opener } = show(undefined);
    (document.activeElement as HTMLElement).blur();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    TestBed.tick();
    expect(root.querySelector('fauve-attachment-viewer')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes on a backdrop click', () => {
    const { fixture, root } = show(undefined);
    root.querySelector<HTMLElement>('.backdrop')?.click();
    fixture.detectChanges();
    expect(root.querySelector('fauve-attachment-viewer')).toBeNull();
  });

  it('keeps Tab and Shift+Tab inside, and brings focus back from outside', () => {
    const { root, opener } = show(undefined);
    const [copy, download, close] = [
      ...root.querySelectorAll<HTMLButtonElement>('.viewer-head button'),
    ];
    const press = (target: HTMLElement, shiftKey: boolean): KeyboardEvent => {
      const tab = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(tab);
      return tab;
    };
    close?.focus();
    expect(press(close as HTMLElement, false).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(copy);
    expect(press(copy as HTMLElement, true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);
    download?.focus();
    expect(press(download as HTMLElement, false).defaultPrevented).toBe(false);
    opener.focus();
    expect(press(opener, false).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(copy);
  });

  it('takes focus back from a clicked page frame, so Escape still closes', () => {
    const { root } = show(undefined);
    const frame = document.createElement('iframe');
    frame.tabIndex = 0;
    root.querySelector('.viewer')?.append(frame);
    frame.focus();
    window.dispatchEvent(new Event('blur'));
    expect(document.activeElement).toBe(root.querySelector('.viewer'));
  });
});
