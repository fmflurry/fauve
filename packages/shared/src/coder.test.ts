import { describe, expect, it } from 'vitest';
import { coderSessionTitle, readCoderSessionTitle, type CodeTarget } from './coder.js';

const target: CodeTarget = {
  id: 'gc',
  project: 'demo.app',
  directory: '/work/gc',
  agent: 'claude',
  model: 'claude-opus-5-6',
  effort: 'high',
  location: 'gateway',
  machine: 'Main Mac',
};

describe('Coder session title', () => {
  it('keeps the existing report line and records only an actual tmux pane', () => {
    const title = 'demo.app · claude · claude-opus-5-6 · effort high · gateway · Main Mac';
    expect(coderSessionTitle(target)).toBe(title);
    expect(coderSessionTitle(target, true)).toBe(title + ' · tmux');
    expect(readCoderSessionTitle(title + ' · tmux')).toEqual({
      project: target.project,
      agent: target.agent,
      model: target.model,
      effort: target.effort,
      location: target.location,
      machine: target.machine,
      tmux: true,
    });
  });

  it('keeps defaults and a machine actually named tmux', () => {
    const caption = coderSessionTitle({
      ...target,
      project: 'Atelier / Démo',
      location: 'client',
      machine: 'tmux',
      model: undefined,
      effort: undefined,
      tmux: true,
    });
    expect(caption).toBe('Atelier / Démo · claude · agent default · client · tmux');
    expect(readCoderSessionTitle(caption)).toEqual({
      project: 'Atelier / Démo',
      agent: 'claude',
      model: undefined,
      location: 'client',
      machine: 'tmux',
      tmux: false,
    });
  });

  it.each([
    'Hello · world',
    'Shop · claude · model · high · gateway · Mac',
    'Shop · claude · model · effort  · gateway · Mac',
    'Shop · claude · model · unknown · Mac',
    'Shop · claude · model · gateway · Mac · tmux · extra',
    'Shop · claude · model · gateway · Mac · busy',
    'Shop · claude · model · gateway · ',
  ])('leaves other text intact (%s)', (text) => {
    expect(readCoderSessionTitle(text)).toBeNull();
  });
});
