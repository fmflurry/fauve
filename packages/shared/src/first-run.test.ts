import { describe, expect, it } from 'vitest';
import { exportTemplate, importTemplate, golemTemplates, parseHostActivity } from './first-run.js';
import { parseCreateBotRequest, parseUpdateBotRequest } from './protocol.js';

describe('host activity', () => {
  it('reads the counts and the golems', () => {
    expect(
      parseHostActivity({
        turns: 1,
        jobs: 2,
        golems: [{ id: 'a', name: 'Atlas', turns: 1, jobs: 2 }],
      }),
    ).toEqual({ turns: 1, jobs: 2, golems: [{ id: 'a', name: 'Atlas', turns: 1, jobs: 2 }] });
  });

  it('refuses a malformed answer', () => {
    expect(parseHostActivity({ turns: -1, jobs: 0, golems: [] })).toBeNull();
    expect(parseHostActivity({ ok: true })).toBeNull();
  });
});

describe('golem templates', () => {
  it('each creates and styles a golem with the requests the gateway checks', () => {
    expect(golemTemplates.length).toBeGreaterThanOrEqual(3);
    for (const template of golemTemplates) {
      expect(
        parseCreateBotRequest({ name: template.name, description: template.description }).success,
      ).toBe(true);
      expect(parseUpdateBotRequest({ appearance: template.appearance }).success).toBe(true);
      expect(template.hello.length).toBeGreaterThan(0);
    }
    expect(new Set(golemTemplates.map((template) => template.id)).size).toBe(golemTemplates.length);
  });
});

it('exports only a catalog choice, never personal content, credentials, memory or vault references', () => {
  const bot = {
    templateId: 'writer',
    name: 'Private name',
    memory: 'bank notes',
    description: '{{secrets.PERSONAL}}',
    headers: { Authorization: 'private key' },
    skills: ['private document'],
  };
  expect(exportTemplate(bot)).toBe('fauve-v1/writer');
  expect(importTemplate(exportTemplate(bot))?.name).toBe('Writer');
  expect(importTemplate(exportTemplate(bot) + '?key=oops')).toBeNull();
  expect(exportTemplate({ ...bot, templateId: '{{secrets.KEY}}' })).toBe('fauve-v1/assistant');
});

it('shares a feline template using only the species and sprout keys', () => {
  const code = 'fauve-v1/writer/lynx/clover';
  const appearance = importTemplate(code)?.appearance;
  expect(appearance?.species).toBe('lynx');
  expect(appearance && exportTemplate({ templateId: 'writer', appearance })).toBe(code);
  expect(importTemplate('fauve-v1/writer/unknown/clover')).toBeNull();
});
