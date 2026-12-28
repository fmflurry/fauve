import { describe, expect, it } from 'vitest';
import {
  addedEntry,
  defaultFallbackList,
  changedEntry,
  movedEntry,
  fallbackRequest,
  removedEntry,
} from '@/modules/bots/core/rules/fallback-list';

const opencode = { agent: 'opencode', model: 'opencode-go/kimi', effort: 'max' };
const codex = { agent: 'codex', model: 'gpt-5.5', effort: 'high' };

describe('fallback list edits', () => {
  it('drops the model and effort with a new agent, and the effort with a new model', () => {
    expect(changedEntry([opencode, codex], 0, { agent: 'claude' })).toEqual([
      { agent: 'claude', model: null, effort: null },
      codex,
    ]);
    expect(changedEntry([opencode], 0, { model: 'opencode-go/glm' })).toEqual([
      { agent: 'opencode', model: 'opencode-go/glm', effort: null },
    ]);
    expect(changedEntry([opencode], 0, { effort: null })).toEqual([
      { agent: 'opencode', model: 'opencode-go/kimi', effort: null },
    ]);
    expect(changedEntry([opencode], 3, { effort: 'low' })).toEqual([opencode]);
  });

  it('moves an entry up or down, and leaves the ends alone', () => {
    expect(movedEntry([opencode, codex], 1, -1)).toEqual([codex, opencode]);
    expect(movedEntry([opencode, codex], 0, 1)).toEqual([codex, opencode]);
    expect(movedEntry([opencode, codex], 0, -1)).toEqual([opencode, codex]);
    expect(movedEntry([opencode, codex], 1, 1)).toEqual([opencode, codex]);
  });

  it('removes an entry, down to none, which is off', () => {
    expect(removedEntry([opencode, codex], 0)).toEqual([codex]);
    expect(removedEntry([codex], 0)).toEqual([]);
  });

  it('adds the first installed agent the list lacks, up to six entries', () => {
    expect(addedEntry([opencode], ['opencode', 'codex'])).toEqual([
      opencode,
      { agent: 'codex', model: null, effort: null },
    ]);
    expect(addedEntry([opencode], ['opencode'])).toEqual([
      opencode,
      { agent: 'opencode', model: null, effort: null },
    ]);
    expect(addedEntry([], [])).toEqual([]);
    const full = Array.from({ length: 6 }, () => codex);
    expect(addedEntry(full, ['claude'])).toEqual(full);
  });
});

describe('fallbackRequest', () => {
  it('keeps Antigravity, a catalog agent', () => {
    const antigravity = { agent: 'antigravity', model: 'gemini-3-pro', effort: null };
    expect(fallbackRequest([codex, antigravity])).toEqual([codex, antigravity]);
  });

  it('keeps the catalog agents and drops one this build does not know', () => {
    expect(fallbackRequest([codex, { agent: 'mistral', model: null, effort: null }])).toEqual([
      codex,
    ]);
  });
});

describe('defaultFallbackList', () => {
  it("lists the installed agents, the default agent first, never the golem's own", () => {
    const entry = (agent: string) => ({ agent, model: null, effort: null });
    expect(defaultFallbackList('opencode', ['claude', 'opencode', 'codex'], 'claude')).toEqual([
      entry('opencode'),
      entry('codex'),
    ]);
    expect(defaultFallbackList(null, ['codex', 'claude'], null)).toEqual([
      entry('claude'),
      entry('codex'),
    ]);
    expect(defaultFallbackList(null, ['custom'], null)).toEqual([]);
  });
});
