import { describe, expect, it } from 'vitest';
import {
  outsideOpenHint,
  outsideOpenLabel,
  outsideOpenTitle,
  revealLabel,
} from './attachment-open';

describe('attachment open rules (ADR 0253)', () => {
  it('names the action by where it goes, and says for a moment when it did not', () => {
    expect(outsideOpenLabel('app', null)).toBe('Default app');
    expect(outsideOpenLabel('tab', null)).toBe('New tab');
    expect(outsideOpenLabel('app', 'opened')).toBe('Default app');
    expect(outsideOpenLabel('app', 'refused')).toBe('Can’t open');
    expect(outsideOpenLabel('app', 'failed')).toBe('Open failed');
    expect(outsideOpenTitle('app', 'q3.pdf')).toBe('Open q3.pdf in its default app');
    expect(outsideOpenTitle('tab', 'q3.pdf')).toBe('Open q3.pdf in a new tab');
    expect(outsideOpenHint(null)).toBeNull();
    expect(outsideOpenHint('refused')).toContain('Download it');
  });

  it('names the file manager of the system', () => {
    expect(revealLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('Show in Finder');
    expect(revealLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Show in Explorer');
    expect(revealLabel('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Show in folder');
  });
});
