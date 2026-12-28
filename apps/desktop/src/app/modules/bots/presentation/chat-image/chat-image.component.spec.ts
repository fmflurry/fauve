import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { ImageSize } from '@/core/preferences';
import { ChatImage } from './chat-image.component';

type Setup = {
  readonly fixture: ComponentFixture<ChatImage>;
  readonly host: HTMLElement;
  readonly sizes: ImageSize[];
  readonly opened: number[];
};

async function render(inputs: {
  readonly size: ImageSize;
  readonly src?: string | null;
  readonly openable?: boolean;
  readonly showAs?: 'small' | 'full';
}): Promise<Setup> {
  await TestBed.configureTestingModule({ imports: [ChatImage] }).compileComponents();
  const fixture = TestBed.createComponent(ChatImage);
  fixture.componentRef.setInput('src', inputs.src === undefined ? 'blob:picture' : inputs.src);
  fixture.componentRef.setInput('name', 'picture.png');
  fixture.componentRef.setInput('alt', 'picture.png');
  fixture.componentRef.setInput('size', inputs.size);
  fixture.componentRef.setInput('openable', inputs.openable ?? true);
  if (inputs.showAs !== undefined) {
    fixture.componentRef.setInput('showAs', inputs.showAs);
  }
  const sizes: ImageSize[] = [];
  const opened: number[] = [];
  fixture.componentInstance.sizeChange.subscribe((size) => sizes.push(size));
  fixture.componentInstance.opened.subscribe(() => opened.push(1));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement, sizes, opened };
}

const button = (host: HTMLElement, label: string): HTMLButtonElement | null =>
  host.querySelector(`button[aria-label="${label}"]`);

describe('ChatImage', () => {
  it('shows a small image that expands to full size and opens in the viewer', async () => {
    const { host, sizes, opened } = await render({ size: 'small' });
    expect(host.querySelector('.chat-image')?.classList.contains('full')).toBe(false);
    expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:picture');

    button(host, 'Full size')?.click();
    expect(sizes).toEqual(['full']);

    button(host, 'Open picture.png')?.click();
    expect(opened).toHaveLength(1);
  });

  it('reduces a full-size image back to small, and hides it', async () => {
    const { host, sizes } = await render({ size: 'full' });
    expect(host.querySelector('.chat-image')?.classList.contains('full')).toBe(true);
    expect(button(host, 'Full size')).toBeNull();

    button(host, 'Small size')?.click();
    button(host, 'Hide picture.png')?.click();
    expect(sizes).toEqual(['small', 'hidden']);
  });

  it('folds a hidden image into one line that shows it again', async () => {
    const { host, sizes } = await render({ size: 'hidden', showAs: 'full' });
    expect(host.querySelector('img')).toBeNull();
    const line = host.querySelector<HTMLButtonElement>('button.image-line');
    expect(line?.getAttribute('aria-label')).toBe('Show image picture.png');
    expect(line?.textContent).toMatch(/Image\s*picture\.png/);

    line?.click();
    expect(sizes).toEqual(['full']);
  });

  it('shows a hidden image small unless told otherwise', async () => {
    const { host, sizes } = await render({ size: 'hidden' });
    host.querySelector<HTMLButtonElement>('button.image-line')?.click();
    expect(sizes).toEqual(['small']);
  });

  it('keeps keyboard focus on the control that replaces the one pressed', async () => {
    const { fixture, host } = await render({ size: 'small' });
    fixture.componentInstance.sizeChange.subscribe((size) => {
      fixture.componentRef.setInput('size', size);
    });
    const hide = button(host, 'Hide picture.png');
    hide?.focus();
    hide?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(host.querySelector('button.image-line'));

    host.querySelector<HTMLButtonElement>('button.image-line')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(button(host, 'Hide picture.png'));
  });

  it('leaves focus alone when the size changes from elsewhere', async () => {
    const { fixture, host } = await render({ size: 'small' });
    const outside = document.body.appendChild(document.createElement('button'));
    onTestFinished(() => outside.remove());
    outside.focus();
    fixture.componentRef.setInput('size', 'hidden');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(outside);
    expect(host.querySelector('button.image-line')).not.toBeNull();
  });

  it('names an image whose bytes are not there instead of a broken picture', async () => {
    const { host } = await render({ size: 'small', src: null });
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('.image-gone')?.textContent?.trim()).toBe('picture.png');
  });

  it('keeps an image that has no viewer as a plain picture', async () => {
    const { host } = await render({ size: 'small', openable: false });
    expect(button(host, 'Open picture.png')).toBeNull();
    expect(button(host, 'Copy picture.png')).toBeNull();
    expect(host.querySelector('img')?.getAttribute('alt')).toBe('picture.png');
  });

  it('asks for a copy of the file, and says how the copy went', async () => {
    const { fixture, host } = await render({ size: 'small' });
    let asked = 0;
    fixture.componentInstance.copyFile.subscribe(() => asked++);
    const copy = button(host, 'Copy picture.png');
    expect(copy?.getAttribute('title')).toBe('Copy');
    copy?.click();
    expect(asked).toBe(1);

    fixture.componentRef.setInput('copyState', 'copied');
    fixture.detectChanges();
    expect(button(host, 'Copied picture.png')?.getAttribute('title')).toBe('Copied');

    fixture.componentRef.setInput('copyState', 'unsupported');
    fixture.detectChanges();
    expect(button(host, 'Can’t copy picture.png')?.getAttribute('title')).toBe(
      'This file cannot be copied here. Download it instead.',
    );
  });
});
