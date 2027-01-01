import { describe, expect, it } from 'vitest';
import { companionStep, serverActivity } from './companion-activity';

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
    expect(companionStep('Checking the code', 'tool').prop).toBe('laptop');
    expect(companionStep('Searching for cafés', 'intent').prop).toBe('search');
    expect(companionStep('Searching files', 'delta').prop).toBe('write');
  });

  it('shows a laptop for operations without claiming an intent was a tool call', () => {
    const text = 'Compression de la photo sous 5 Mo';
    expect(companionStep(text, 'intent')).toEqual({ text, action: 'work', prop: 'laptop' });
    expect(companionStep(text, 'tool')).toEqual({ text, action: 'tool', prop: 'laptop' });
    expect(companionStep('Running a search index migration', 'tool').prop).toBe('laptop');
    expect(companionStep('Conversion du fichier', 'intent').prop).toBe('laptop');
  });

  it('keeps the hands free before a step, while thinking and during a wait', () => {
    expect(companionStep(null).prop).toBeNull();
    expect(companionStep('Waiting for a response', 'tool').prop).toBeNull();
    expect(companionStep('Working through it', 'reasoning').prop).toBeNull();
    expect(companionStep('Reading the task', 'reasoning').prop).toBeNull();
    expect(companionStep('Réflexion…').prop).toBeNull();
    expect(companionStep('Working through it').prop).toBeNull();
    expect(companionStep('Waiting for the export', 'intent').prop).toBeNull();
    expect(companionStep('En attente de validation', 'intent').prop).toBeNull();
    expect(serverActivity([], 0).step.prop).toBeNull();
  });
});
