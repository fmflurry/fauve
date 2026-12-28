import { describe, expect, it } from 'vitest';
import { mergedSecretHosts, parseSaveSecretRequest } from './secrets.js';

describe('a secret keeps its hosts (ADR 0235)', () => {
  it('lets a Settings save set, clear, or leave out the hosts', () => {
    expect(parseSaveSecretRequest({ value: 'new' }).data).toEqual({ value: 'new' });
    expect(parseSaveSecretRequest({ hosts: ['app.taskboard.example'] }).data).toEqual({
      hosts: ['app.taskboard.example'],
    });
    expect(parseSaveSecretRequest({ hosts: [] }).data).toEqual({ hosts: [] });
  });

  it.each([
    [['https://app.taskboard.example']],
    [['app.taskboard.example:443']],
    [['App.TaskBoard.example/login']],
    [['a.fr', 'b.fr', 'c.fr', 'd.fr', 'e.fr']],
  ])('refuses the hosts %j', (hosts) => {
    expect(parseSaveSecretRequest({ hosts }).success).toBe(false);
  });

  it('adds an input host to the stored ones, each once', () => {
    expect(mergedSecretHosts([], ['app.taskboard.example'])).toEqual(['app.taskboard.example']);
    expect(mergedSecretHosts(['www.taskboard.example'], ['app.taskboard.example'])).toEqual([
      'www.taskboard.example',
      'app.taskboard.example',
    ]);
    expect(mergedSecretHosts(['app.taskboard.example', 'b.fr'], ['app.taskboard.example'])).toEqual(
      ['b.fr', 'app.taskboard.example'],
    );
  });

  it('drops the oldest stored host past the cap, never the added one', () => {
    expect(mergedSecretHosts(['a.fr', 'b.fr', 'c.fr', 'd.fr'], ['e.fr'])).toEqual([
      'b.fr',
      'c.fr',
      'd.fr',
      'e.fr',
    ]);
  });
});
