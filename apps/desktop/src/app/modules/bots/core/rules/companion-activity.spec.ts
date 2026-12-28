import { describe, expect, it } from 'vitest';
import { companionStep } from './companion-activity';

describe('companion activity', () => {
  it('recognises the action in a display phrase even when an intent replaces the tool name', () => {
    expect(companionStep('Recherche sur le web', 'tool').prop).toBe('search');
    expect(companionStep('Session: Je cherche un train', 'intent')).toMatchObject({
      text: 'Je cherche un train',
      prop: 'search',
    });
    expect(companionStep('Reading the timetable', 'intent').prop).toBe('read');
    expect(companionStep('Je vérifie les horaires', 'intent').prop).toBe('read');
    expect(companionStep('Rédaction de la réponse', 'intent').prop).toBe('write');
    expect(companionStep('Je recherche des trains', 'intent').prop).toBe('search');
    expect(companionStep('Consultation du web', 'tool').prop).toBe('search');
    expect(companionStep('Checking the code', 'tool').prop).toBeNull();
    expect(companionStep('Searching for cafés', 'intent').prop).toBe('search');
    expect(companionStep('Searching files', 'delta').prop).toBe('write');
  });

  it('does not make up a tool for an unknown action or a wait', () => {
    expect(companionStep(null).prop).toBeNull();
    expect(companionStep('Waiting for a response', 'tool').prop).toBeNull();
    expect(companionStep('Working through it', 'reasoning').prop).toBeNull();
    expect(companionStep('Running a search index migration', 'tool').prop).toBeNull();
  });
});
