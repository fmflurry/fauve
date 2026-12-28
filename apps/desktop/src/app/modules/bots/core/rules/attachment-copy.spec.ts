import { describe, expect, it } from 'vitest';
import { copiedFileName, copyHint, copyLabel } from './attachment-copy';

describe('copiedFileName', () => {
  it('gives a typed plain file the extension of its type unless its name says it (ADR 0253)', () => {
    expect(copiedFileName({ name: 'Report v2.1', kind: 'file' }, 'application/pdf', false)).toBe(
      'Report v2.1.pdf',
    );
    expect(copiedFileName({ name: 'q3.PDF', kind: 'file' }, 'application/pdf', false)).toBe(
      'q3.PDF',
    );
    expect(
      copiedFileName({ name: 'Notes', kind: 'file' }, 'text/markdown; charset=utf-8', true),
    ).toBe('Notes.md');
    expect(
      copiedFileName({ name: 'run.log', kind: 'file' }, 'text/plain; charset=utf-8', true),
    ).toBe('run.log');
  });

  it('keeps a name that already has an extension', () => {
    expect(copiedFileName({ name: 'report.html', kind: 'html' }, 'text/html', true)).toBe(
      'report.html',
    );
    expect(
      copiedFileName({ name: 'site.zip', kind: 'file' }, 'application/octet-stream', false),
    ).toBe('site.zip');
  });

  it.each([
    ['image/png', 'Wide.png'],
    ['image/jpeg', 'Wide.jpg'],
    ['image/gif', 'Wide.gif'],
    ['image/webp', 'Wide.webp'],
    ['image/avif', 'Wide.avif'],
  ])('ends a labelled %s image with its type', (mime, expected) => {
    expect(copiedFileName({ name: 'Wide', kind: 'image' }, mime, false)).toBe(expected);
  });

  it('leaves a labelled image of an unknown type as it is', () => {
    expect(copiedFileName({ name: 'Wide', kind: 'image' }, '', false)).toBe('Wide');
  });

  it('ends a labelled page with .html', () => {
    expect(copiedFileName({ name: 'Plusieurs sessions', kind: 'html' }, 'text/html', true)).toBe(
      'Plusieurs sessions.html',
    );
  });

  it('ends a labelled text file with .txt, and leaves a labelled binary file alone', () => {
    expect(
      copiedFileName({ name: 'Handoff — à lire', kind: 'file' }, 'application/octet-stream', true),
    ).toBe('Handoff — à lire.txt');
    expect(
      copiedFileName({ name: 'Archive', kind: 'file' }, 'application/octet-stream', false),
    ).toBe('Archive');
  });

  it('reads an ending that is not the file’s own type as part of a label', () => {
    expect(copiedFileName({ name: 'Plan v2.1', kind: 'html' }, 'text/html', true)).toBe(
      'Plan v2.1.html',
    );
    expect(copiedFileName({ name: 'Bilan T3.2026', kind: 'image' }, 'image/png', false)).toBe(
      'Bilan T3.2026.png',
    );
    expect(copiedFileName({ name: 'photo.JPEG', kind: 'image' }, 'image/jpeg', false)).toBe(
      'photo.JPEG',
    );
    expect(copiedFileName({ name: 'index.htm', kind: 'html' }, 'text/html', true)).toBe(
      'index.htm',
    );
    expect(
      copiedFileName({ name: 'export.v2', kind: 'file' }, 'application/octet-stream', true),
    ).toBe('export.v2');
  });

  it('does not read a sentence dot as an extension', () => {
    expect(copiedFileName({ name: 'Plan v2. Final', kind: 'html' }, 'text/html', true)).toBe(
      'Plan v2. Final.html',
    );
  });
});

describe('copyLabel', () => {
  it('reads Copy until a copy ends, then says how it went', () => {
    expect(copyLabel(null)).toBe('Copy');
    expect(copyLabel('copied')).toBe('Copied');
    expect(copyLabel('unsupported')).toBe('Can’t copy');
    expect(copyLabel('failed')).toBe('Copy failed');
  });
});

describe('copyHint', () => {
  it('points to Download when the file cannot be copied here', () => {
    expect(copyHint(null)).toBeNull();
    expect(copyHint('copied')).toBeNull();
    expect(copyHint('unsupported')).toBe('This file cannot be copied here. Download it instead.');
    expect(copyHint('failed')).toBe('The copy did not work. Try again, or download the file.');
  });
});
