import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MessageAttachment } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { MessageAttachments, type AttachmentView } from './message-attachments.component';

describe('MessageAttachments', () => {
  it('says that a copy must wait while the file is on its way, and no longer', () => {
    const file: MessageAttachment = {
      id: 'cccccccc-dddd-4eee-8fff-000000000000',
      token: '00000000000000000000000000000001',
      name: 'handoff.md',
      kind: 'file',
      size: 8,
    };
    const blob = signal<Blob | null | undefined>(undefined);
    const view: Partial<AttachmentView> = {
      attachmentBlob: () => blob(),
      attachmentSize: () => '8 B',
      copyLabel: () => 'Copy',
      copyHint: () => null,
      outside: {
        title: () => 'Open it',
        label: () => 'New tab',
      } as unknown as AttachmentView['outside'],
    };
    const fixture = TestBed.createComponent(MessageAttachments);
    fixture.componentRef.setInput('files', [file]);
    fixture.componentRef.setInput('view', view);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const copy = root.querySelector<HTMLButtonElement>('[aria-label="Copy handoff.md"]');
    expect(copy?.getAttribute('aria-disabled')).toBe('true');

    blob.set(new Blob(['# Hello']));
    fixture.detectChanges();
    expect(copy?.hasAttribute('aria-disabled')).toBe(false);

    blob.set(null);
    fixture.detectChanges();
    expect(copy?.hasAttribute('aria-disabled')).toBe(false);
  });
});
