import { describe, expect, it } from 'vitest';
import { routinePreview } from './routine-preview';

describe('routinePreview', () => {
  const block = ['```fauve-ui', '{"ui":[{"type":"text","text":"Inside"}]}', '```'].join('\n');

  it('keeps the surrounding prose and formatting rules for a short preview', () => {
    expect(routinePreview(`**Before**\n${block}\nAfter`)).toBe('Before After');
  });

  it('names a report with only an interface without showing the source', () => {
    expect(routinePreview(block)).toBe('Open report');
    expect(routinePreview(block.replace('{"ui"', '{"title":"Mail","ui"'))).toBe('Mail');
    expect(routinePreview('```fauve-ui\n{"unfinished":')).toBe('Open report');
  });
});
