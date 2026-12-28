import { describe, expect, it } from 'vitest';
import { sessionCardInstruction, siblingSessionsBlock } from './session-card.js';
import { changedContext, contextHashes, parseContextHashes } from './turn-context.js';

const header = 'Changed since your last turn (each part replaces the one you were given before):';

describe('context sections (ADR 0186)', () => {
  const sections = [
    { key: 'memory', text: 'Memory:\nlikes rain' },
    { key: 'skill:weather', text: 'Skill weather:\nread the sky' },
    { key: 'attach', text: 'You can attach a file.' },
  ];

  it('sends every section to a session with no stored hashes', () => {
    expect(changedContext(sections, null)).toBe(sections.map((part) => part.text).join('\n\n'));
    expect(changedContext(sections, undefined)).toBe(changedContext(sections, null));
  });

  it('keeps fresh fences on the wire without resending the same session instructions', () => {
    const section = (title: string, sibling: string) => [
      {
        key: 'session',
        text: [
          sessionCardInstruction({ title, intent: 'Deploy' }),
          siblingSessionsBlock([{ title: sibling, entities: ['#12'] }]),
        ].join('\n\n'),
      },
    ];
    const first = section('Build', 'Test');
    const stored = contextHashes(first);
    const again = section('Build', 'Test');
    expect(first).not.toEqual(again);
    expect(changedContext(again, stored)).toBe('');
    for (const updated of [section('Release', 'Test'), section('Build', 'Review')]) {
      expect(changedContext(updated, stored)).toBe(header + '\n\n' + updated[0]!.text);
    }
    const memory = (text: string) => [{ key: 'memory', text }];
    expect(changedContext(memory(again[0]!.text), contextHashes(memory(first[0]!.text)))).toContain(
      'SESSION:',
    );
  });

  it('sends nothing when no section changed', () => {
    expect(changedContext(sections, contextHashes(sections))).toBe('');
  });

  it('sends only the sections that changed, after a header', () => {
    const stored = contextHashes(sections);
    const now = [{ ...sections[0]!, text: 'Memory:\nlikes rain\nhas a cat' }, ...sections.slice(1)];
    expect(changedContext(now, stored)).toBe(`${header}\n\nMemory:\nlikes rain\nhas a cat`);
  });

  it('sends a new section, and says which ones no longer apply', () => {
    const stored = contextHashes(sections);
    const now = [sections[0]!, { key: 'golems', text: 'Existing golems: Iris' }];
    expect(changedContext(now, stored)).toBe(
      [
        header,
        'Existing golems: Iris',
        'The skill weather given earlier in this session no longer applies.',
        'The instruction about attaching files given earlier in this session no longer applies.',
      ].join('\n\n'),
    );
  });

  it('keeps short hashes that differ by text', () => {
    const hashes = contextHashes(sections);
    expect(Object.keys(hashes)).toEqual(['memory', 'skill:weather', 'attach']);
    expect(Object.values(hashes).every((hash) => /^[0-9a-f]{16}$/.test(hash))).toBe(true);
    expect(new Set(Object.values(hashes)).size).toBe(3);
  });

  it('reads stored hashes, and anything else as none', () => {
    expect(parseContextHashes('{"memory":"ab","bad":1}')).toEqual({ memory: 'ab' });
    expect(parseContextHashes(null)).toBeNull();
    expect(parseContextHashes('not json')).toBeNull();
    expect(parseContextHashes('[1]')).toBeNull();
    expect(parseContextHashes('"x"')).toBeNull();
  });
});
