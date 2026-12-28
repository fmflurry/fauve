import { describe, it, expect } from 'vitest';
import { workAction } from './work-activity';
describe('work gestures', () => {
  it('recognises the gateway captions in both languages and keeps unknown text neutral', () => {
    for (const [text, action] of [
      ['Searching the web', 'search'],
      ['Recherche dans le code', 'search'],
      ['Session: /ship Running the tests', 'tool'],
      ['Lecture d’un fichier', 'read'],
      ['Échange avec Lyra', 'delegate'],
      ['Handing off a task', 'delegate'],
      ['Waiting for a response', 'wait'],
      ['Waiting for coding report', 'wait'],
      ['Writing the reply', 'write'],
      ['Review the plan', 'work'],
      ['Working on it', 'work'],
    ] as const)
      expect(workAction(text)).toBe(action);
    expect(workAction('Looking for hotels', 'tool')).toBe('tool');
    expect(workAction('Searching the web', 'intent')).toBe('work');
    expect(workAction('Searching the web', 'delta')).toBe('write');
    expect(workAction('Title · Reading files', undefined, 'Title')).toBe('read');
  });
});
