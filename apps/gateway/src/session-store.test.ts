import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sessionNotesKept } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { takeTurnActions } from './model-context.js';
import {
  cleanCard,
  entitiesOf,
  sessionCardInstruction,
  siblingSessionsBlock,
} from './session-card.js';
import {
  agentSessionKeptMs,
  closeDue,
  evictable,
  idleCloseMs,
  waitingCloseMs,
} from './session-prune.js';
import {
  mergeEntities,
  plainDigest,
  routesKept,
  searchWords,
  type CleanCard,
  type SessionRow,
} from './session-store.js';
import { openBotStore, type BotStore } from './store.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const otherId = '11111111-2222-4333-8444-555555555555';
const at = '2026-11-25T10:00:00.000Z';

let dirs: string[] = [];
let stores: BotStore[] = [];

afterEach(async () => {
  for (const store of stores) {
    store.close();
  }
  stores = [];
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  dirs = [];
});

async function open(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sessions-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  stores.push(store);
  store.createBot({ id: botId, name: 'Forge', createdAt: at });
  store.createBot({ id: otherId, name: 'Scribe', createdAt: at });
  return store;
}

let next = 0;
function id(): string {
  next += 1;
  return `00000000-0000-4000-8000-${next.toString(16).padStart(12, '0')}`;
}

function start(store: BotStore, title: string, bot = botId, when = at): SessionRow {
  return store.openSession({ id: id(), botId: bot, kind: 'worker', title, intent: title }, when);
}

const card = (over: Partial<CleanCard> = {}): CleanCard => ({
  progress: null,
  question: null,
  entities: [],
  notes: [],
  done: false,
  ...over,
});

describe('the session store', () => {
  it('only considers this golem’s available archives in order of last activity', async () => {
    const store = await open();
    const close = (title: string, when: string, bot = botId) => {
      const session = start(store, title, bot, when);
      store.closeSession(session.id, '2026-11-25T10:20:00.000Z');
      return session.id;
    };
    close('Stale before pruning', '2026-11-20T10:00:00.000Z');
    const first = close('First', at);
    const second = close('Second', '2026-11-25T10:01:00.000Z');
    close('Other golem', at, otherId);
    store.reopenSession(close('Open again', at), at);
    store.deleteSessionArchive(close('Forgotten', at));
    expect(store.recentSessionArchives(botId, at, 5).map((entry) => entry.sessionId)).toEqual([
      second,
      first,
    ]);
    expect(store.recentSessionArchives(botId, at, 1)).toMatchObject([{ sessionId: second }]);
  });

  it('opens a session idle, lists the open ones by last activity, and never lists the router', async () => {
    const store = await open();
    const first = start(store, 'Fix CI on #229');
    const second = start(store, 'Board dropdowns', botId, '2026-11-25T10:05:00.000Z');
    store.openSession({ id: id(), botId, kind: 'orchestrator', title: 'Router', intent: '' }, at);
    start(store, 'Elsewhere', otherId);
    expect(first).toMatchObject({ state: 'idle', done: false, notes: 0, digest: null });
    expect(store.listOpenSessions(botId).map((row) => row.id)).toEqual([second.id, first.id]);
    expect(store.orchestratorSession(botId)?.title).toBe('Router');
    expect(store.hasSessions(botId)).toBe(true);
    expect(store.listAllOpenSessions()).toHaveLength(3);
  });

  it('cuts a title and an intent to their limits', async () => {
    const store = await open();
    const session = store.openSession(
      { id: id(), botId, kind: 'worker', title: `a\n${'b'.repeat(200)}`, intent: 'c'.repeat(400) },
      at,
    );
    expect(Array.from(session.title).length).toBe(60);
    expect(session.title.includes('\n')).toBe(false);
    expect(Array.from(session.intent).length).toBe(160);
  });

  it('keeps the card: progress, question, merged entities, done, and notes without near twins', async () => {
    const store = await open();
    const session = start(store, 'Fix CI');
    store.updateSessionCard(
      session.id,
      card({
        progress: 'npm ci fails on the lockfile',
        question: 'Bump the lockfile?',
        entities: ['#229', 'ci.yml'],
        notes: ['CI failed on the lockfile; the workflow now uses pnpm 10'],
      }),
      at,
    );
    store.updateSessionCard(
      session.id,
      card({
        entities: ['CI.yml', 'pnpm-lock.yaml'],
        notes: ['The workflow now uses pnpm 10; CI failed on the lockfile', 'PR #231 opened'],
        done: true,
      }),
      '2026-11-25T10:01:00.000Z',
    );
    const after = store.getSession(session.id);
    expect(after).toMatchObject({
      progress: 'npm ci fails on the lockfile',
      openQuestion: null,
      entities: ['#229', 'CI.yml', 'pnpm-lock.yaml'],
      done: true,
      notes: 2,
      lastActivityAt: '2026-11-25T10:01:00.000Z',
    });
    expect(store.sessionNotes(session.id)).toEqual([
      'CI failed on the lockfile; the workflow now uses pnpm 10',
      'PR #231 opened',
    ]);
  });

  it('keeps only the newest notes of a long session', async () => {
    const store = await open();
    const session = start(store, 'Long');
    for (let index = 0; index < sessionNotesKept + 5; index += 1) {
      store.updateSessionCard(
        session.id,
        card({ notes: [`fact number ${index} about build ${index * 7919}`] }),
        at,
      );
    }
    const notes = store.sessionNotes(session.id);
    expect(notes).toHaveLength(sessionNotesKept);
    expect(notes[0]).toContain('fact number 5 ');
  });

  it('an owner message restarts the clock and clears done', async () => {
    const store = await open();
    const session = start(store, 'Report');
    store.updateSessionCard(session.id, card({ done: true }), at);
    store.ownerWrote(session.id, 'make it\nshorter', '2026-11-25T10:09:00.000Z');
    expect(store.getSession(session.id)).toMatchObject({
      done: false,
      lastOwner: 'make it shorter',
      lastActivityAt: '2026-11-25T10:09:00.000Z',
    });
    store.addSessionEntities(session.id, ['report.md', 'REPORT.md']);
    expect(store.getSession(session.id)?.entities).toEqual(['REPORT.md']);
  });

  it('resumes its agent session only on the same agent and generation', async () => {
    const store = await open();
    const session = start(store, 'Fix CI');
    expect(store.sessionAgent(session.id, 'claude', 0)).toBeNull();
    store.saveSessionAgent(session.id, 'claude', 0, {
      id: 'acp-1',
      seenSeq: 4,
      replySeq: 5,
      startedSeq: 4,
      usedTokens: 1200,
      lastTurnAt: at,
      instructionsHash: 'abc',
      contextHashes: { memory: '0123456789abcdef' },
    });
    expect(store.sessionAgent(session.id, 'claude', 0)).toEqual({
      id: 'acp-1',
      seenSeq: 4,
      replySeq: 5,
      startedSeq: 4,
      usedTokens: 1200,
      lastTurnAt: at,
      instructionsHash: 'abc',
      contextHashes: { memory: '0123456789abcdef' },
    });
    expect(store.sessionAgent(session.id, 'opencode', 0)).toBeNull();
    expect(store.sessionAgent(session.id, 'claude', 1)).toBeNull();
    store.clearSessionAgent(session.id);
    expect(store.sessionAgent(session.id, 'claude', 0)).toBeNull();
  });

  it('adopts the agent session a golem already had', async () => {
    const store = await open();
    const session = store.openSession(
      {
        id: id(),
        botId,
        kind: 'worker',
        title: 'First',
        intent: '',
        adopt: {
          agent: null,
          generation: 0,
          session: { id: 'legacy', seenSeq: 9, replySeq: 10, usedTokens: 300, lastTurnAt: at },
        },
      },
      at,
    );
    expect(store.sessionAgent(session.id, null, 0)).toMatchObject({ id: 'legacy', seenSeq: 9 });
  });

  it('closes a session into an archive entry in one step, and reopens it not done', async () => {
    const store = await open();
    const session = start(store, 'Fix CI on #229');
    store.updateSessionCard(
      session.id,
      card({
        progress: 'CI is green',
        entities: ['#229'],
        notes: ['The workflow uses pnpm 10', 'Merged as 9ed872f0'],
        done: true,
      }),
      at,
    );
    const closedAt = '2026-11-25T10:20:00.000Z';
    expect(store.closeSession(session.id, closedAt)).toBe(true);
    expect(store.closeSession(session.id, closedAt)).toBe(false);
    expect(store.getSession(session.id)).toMatchObject({
      state: 'closed',
      closedAt,
      digest: 'CI is green\n- The workflow uses pnpm 10\n- Merged as 9ed872f0',
    });
    expect(store.listOpenSessions(botId)).toEqual([]);
    expect(store.listSessions(botId).map((row) => row.state)).toEqual(['closed']);
    expect(store.sessionArchive(session.id)).toEqual({
      sessionId: session.id,
      title: 'Fix CI on #229',
      intent: 'Fix CI on #229',
      digest: 'CI is green\n- The workflow uses pnpm 10\n- Merged as 9ed872f0',
      entities: ['#229'],
      closedAt,
    });
    store.setSessionState(session.id, 'running', closedAt);
    expect(store.getSession(session.id)?.state).toBe('closed');
    const notes = store.getSession(session.id)?.notes;
    store.updateSessionCard(
      session.id,
      card({ progress: 'written too late', notes: ['a note written too late'] }),
      closedAt,
    );
    expect(store.getSession(session.id)?.notes).toBe(notes);
    store.ownerWrote(session.id, 'too late', closedAt);
    expect(store.getSession(session.id)).toMatchObject({ progress: 'CI is green', lastOwner: '' });
    store.reopenSession(session.id, '2026-11-25T11:00:00.000Z');
    expect(store.getSession(session.id)).toMatchObject({
      state: 'idle',
      done: false,
      closedAt: null,
      digest: null,
      lastActivityAt: '2026-11-25T11:00:00.000Z',
    });
  });

  it('finds a closed session by its words, without accents, a title hit first, its own golem only', async () => {
    const store = await open();
    const ci = start(store, 'Fix CI');
    store.updateSessionCard(ci.id, card({ notes: ['npm ci échoue sur le lockfile'] }), at);
    const report = start(store, 'Lockfile report');
    store.updateSessionCard(report.id, card({ progress: 'sent v2' }), at);
    const still = start(store, 'Lockfile cleanup still open');
    const foreign = start(store, 'Lockfile elsewhere', otherId);
    for (const session of [ci, report, foreign]) {
      store.closeSession(session.id, '2026-11-25T10:30:00.000Z');
    }
    expect(store.searchSessionArchive(botId, 'echoue', 5).map((entry) => entry.sessionId)).toEqual([
      ci.id,
    ]);
    expect(
      store.searchSessionArchive(botId, 'the lockfile', 5).map((entry) => entry.sessionId),
    ).toEqual([report.id, ci.id]);
    expect(store.searchSessionArchive(botId, 'lockfile', 1)).toHaveLength(1);
    expect(store.searchSessionArchive(botId, 'lockfile', 5, '2026-11-26T00:00:00.000Z')).toEqual(
      [],
    );
    expect(store.searchSessionArchive(botId, 'a of to', 5)).toEqual([]);
    expect(store.searchSessionArchive(botId, 'lockfile" OR title:x NEAR(', 5)).toHaveLength(2);
    expect(store.getSession(still.id)?.state).toBe('idle');
    store.reopenSession(report.id, at);
    expect(
      store.searchSessionArchive(botId, 'lockfile', 5).map((entry) => entry.sessionId),
    ).toEqual([ci.id]);
  });

  it('replaces a digest, indexes the new words, and deletes what a closed session left', async () => {
    const store = await open();
    const session = start(store, 'Fix CI');
    store.updateSessionCard(session.id, card({ notes: ['first note about gradle'] }), at);
    expect(store.deleteSessionArchive(session.id)).toBe(false);
    store.closeSession(session.id, at);
    store.setSessionDigest(session.id, '- merged: the build moved to bazel');
    expect(store.getSession(session.id)?.digest).toBe('- merged: the build moved to bazel');
    expect(store.searchSessionArchive(botId, 'bazel', 5)).toHaveLength(1);
    expect(store.searchSessionArchive(botId, 'gradle', 5)).toHaveLength(0);
    expect(store.deleteSessionArchive(session.id)).toBe(true);
    expect(store.searchSessionArchive(botId, 'bazel', 5)).toEqual([]);
    expect(store.sessionNotes(session.id)).toEqual([]);
    expect(store.getSession(session.id)).toMatchObject({ state: 'closed', digest: null });
  });

  it('drops the agent session of a session closed long ago', async () => {
    const store = await open();
    const old = start(store, 'Old');
    const recent = start(store, 'Recent');
    for (const session of [old, recent]) {
      store.saveSessionAgent(session.id, null, 0, { id: 'acp', seenSeq: 1, replySeq: 2 });
    }
    store.closeSession(old.id, '2026-10-01T00:00:00.000Z');
    store.closeSession(recent.id, '2026-11-24T00:00:00.000Z');
    const cut = new Date(Date.parse(at) - agentSessionKeptMs).toISOString();
    expect(store.dropOldAgentSessions(cut)).toBe(1);
    expect(store.sessionAgent(old.id, null, 0)).toBeNull();
    expect(store.sessionAgent(recent.id, null, 0)).not.toBeNull();
  });

  it("reads a session's rows after a mark as its own, whatever the golem's other sessions wrote", async () => {
    const store = await open();
    const mine = start(store, 'Fix CI');
    const other = start(store, 'Board');
    const write = (content: string, sessionId: string): number => {
      const row = store.appendMessage({
        id: id(),
        botId,
        role: 'user',
        content,
        createdAt: at,
        sourceDeviceId: null,
        screenshotId: null,
        sessionId,
      });
      return store.messageSeq(row.id) ?? 0;
    };
    const mark = write('first', mine.id);
    write('second', mine.id);
    for (let index = 0; index < 30; index += 1) {
      write(`noise ${index}`, other.id);
    }
    write('third', mine.id);
    expect(
      store.listSessionMessagesAfter(botId, mine.id, mark, 22).map((row) => row.content),
    ).toEqual(['second', 'third']);
    expect(store.listSessionMessagesAfter(botId, other.id, 0, 2).map((row) => row.content)).toEqual(
      ['noise 28', 'noise 29'],
    );
  });

  it('tags a message with its session and reads it back', async () => {
    const store = await open();
    const session = start(store, 'Fix CI');
    const message = store.appendMessage({
      id: id(),
      botId,
      role: 'user',
      content: 'fix CI',
      createdAt: at,
      sourceDeviceId: null,
      screenshotId: null,
    });
    expect(message.sessionId).toBeUndefined();
    store.setMessageSession(message.id, session.id);
    expect(store.getMessage(botId, message.id)?.sessionId).toBe(session.id);
    const tagged = store.appendMessage({
      id: id(),
      botId,
      role: 'assistant',
      content: 'on it',
      createdAt: at,
      sourceDeviceId: null,
      screenshotId: null,
      sessionId: session.id,
    });
    expect(tagged.sessionId).toBe(session.id);
    expect(store.listMessages(botId)?.map((row) => row.sessionId)).toEqual([
      session.id,
      session.id,
    ]);
  });

  it('records a route once per message, lists the picks that wait, and keeps a correction', async () => {
    const store = await open();
    const session = start(store, 'Fix CI');
    const say = (content: string): string =>
      store.appendMessage({
        id: id(),
        botId,
        role: 'user',
        content,
        createdAt: at,
        sourceDeviceId: null,
        screenshotId: null,
      }).id;
    const asked = say('looks good');
    const choices = [
      { to: session.id, title: 'Fix CI' },
      { to: 'new' as const, title: 'New session' },
    ];
    store.recordRoute(
      {
        id: id(),
        botId,
        messageId: asked,
        sessionId: null,
        mode: 'asked',
        by: 'orchestrator',
        evidence: 'topic',
        choices,
      },
      at,
    );
    expect(store.pendingChoices(botId)).toEqual([{ messageId: asked, choices }]);
    const gone = say('never mind');
    store.recordRoute(
      {
        id: id(),
        botId,
        messageId: gone,
        sessionId: null,
        mode: 'asked',
        by: 'rule',
        evidence: 'invalid',
        choices,
      },
      at,
    );
    expect(store.pendingChoices(botId)).toHaveLength(2);
    store.deleteBotMessage(botId, gone);
    expect(store.pendingChoices(botId)).toEqual([{ messageId: asked, choices }]);
    store.recordRoute(
      {
        id: id(),
        botId,
        messageId: asked,
        sessionId: session.id,
        mode: 'resumed',
        by: 'owner',
        evidence: 'picked',
      },
      '2026-11-25T10:01:00.000Z',
    );
    expect(store.pendingChoices(botId)).toEqual([]);
    expect(store.routeOf(asked)).toMatchObject({
      sessionId: session.id,
      mode: 'resumed',
      by: 'owner',
      message: 'looks good',
      correctedTo: null,
    });
    store.correctRoute(asked, 'new');
    expect(store.recentRoutes(botId, 20)).toMatchObject([{ messageId: asked, correctedTo: 'new' }]);
    expect(store.routeOf(gone)).toBeNull();
    expect(store.routeOf(id())).toBeNull();
  });

  it('keeps the newest routes of a golem, and a waiting pick whatever its age', async () => {
    const store = await open();
    const stamp = (index: number): string => new Date(Date.parse(at) + index * 1000).toISOString();
    const pick = store.appendMessage({
      id: id(),
      botId,
      role: 'user',
      content: 'which one?',
      createdAt: at,
      sourceDeviceId: null,
      screenshotId: null,
    }).id;
    store.recordRoute(
      {
        id: id(),
        botId,
        messageId: pick,
        sessionId: null,
        mode: 'asked',
        by: 'rule',
        evidence: 'invalid',
        choices: [{ to: 'new', title: 'New session' }],
      },
      stamp(0),
    );
    for (let index = 1; index <= routesKept + 10; index += 1) {
      store.recordRoute(
        {
          id: id(),
          botId,
          messageId: id(),
          sessionId: null,
          mode: 'answered',
          by: 'rule',
          evidence: 'self',
        },
        stamp(index),
      );
    }
    expect(store.recentRoutes(botId, 1000).length).toBeLessThanOrEqual(routesKept);
    expect(store.routeOf(pick)?.mode).toBe('asked');
  });

  it('tells its listeners once per golem after a write, and survives a broken one', async () => {
    const store = await open();
    const heard: string[] = [];
    store.onSessionsChange(() => {
      throw new Error('broken listener');
    });
    const leave = store.onSessionsChange((changed) => heard.push(changed));
    const session = start(store, 'Fix CI');
    store.setSessionState(session.id, 'running', at);
    store.touchSessions(otherId);
    await Promise.resolve();
    expect(heard.sort()).toEqual([otherId, botId].sort());
    leave();
    store.touchSessions(botId);
    await Promise.resolve();
    expect(heard).toHaveLength(2);
  });

  it('deleting the golem takes its sessions, notes, archive, and routes', async () => {
    const store = await open();
    const session = start(store, 'Fix CI');
    store.updateSessionCard(session.id, card({ notes: ['a note worth keeping here'] }), at);
    store.closeSession(session.id, at);
    const kept = start(store, 'Elsewhere', otherId);
    expect(store.deleteBot(botId)).not.toBeNull();
    expect(store.getSession(session.id)).toBeNull();
    expect(store.sessionNotes(session.id)).toEqual([]);
    expect(store.sessionArchive(session.id)).toBeNull();
    expect(store.getSession(kept.id)).not.toBeNull();
  });
});

describe('store helpers', () => {
  it('merges entities newest last, once each, within the limit', () => {
    expect(mergeEntities(['#1', 'a.ts'], ['A.TS', '#2'])).toEqual(['#1', 'A.TS', '#2']);
    const many = Array.from({ length: 20 }, (_, index) => `f${index}.ts`);
    const merged = mergeEntities([], many);
    expect(merged).toHaveLength(12);
    expect(merged.at(-1)).toBe('f19.ts');
  });

  it('builds a digest from the progress, the open question, and the newest 12 notes', () => {
    const notes = Array.from({ length: 15 }, (_, index) => `note ${index}`);
    const digest = plainDigest({ progress: 'half done', openQuestion: 'Which one?' }, notes);
    const lines = digest.split('\n');
    expect(lines.slice(0, 3)).toEqual(['half done', 'Open question: Which one?', '- note 3']);
    expect(lines).toHaveLength(14);
    expect(
      Array.from(plainDigest({ progress: 'x'.repeat(3000), openQuestion: null }, [])).length,
    ).toBe(1500);
  });

  it('keeps the words of a search worth matching', () => {
    expect(searchWords("L'échec du CI sur #229 et the pnpm-lock")).toEqual([
      'echec',
      '229',
      'pnpm-lock',
    ]);
    expect(searchWords('a to of')).toEqual([]);
    expect(searchWords('_a_ node_modules')).toEqual(['node', 'modules']);
  });
});

describe('the session card', () => {
  it('takes the SESSION line off a session turn and leaves it on any other', () => {
    const reply = 'Done.\nUSED SKILL: ci\nSESSION: {"progress":"green","done":true}';
    const taken = takeTurnActions(reply, { golem: false, mcpCapable: false, session: true });
    expect(taken.reply).toBe('Done.');
    expect(taken.card).toBe('{"progress":"green","done":true}');
    expect(taken.usedSkills).toEqual(['ci']);
    const plain = takeTurnActions('Done.\nSESSION: {"progress":"x"}', {
      golem: false,
      mcpCapable: false,
    });
    expect(plain.card).toBeNull();
    expect(plain.reply).toContain('SESSION:');
  });

  it('cuts the card to its limits and refuses done while a question is open', () => {
    const clean = cleanCard(
      JSON.stringify({
        progress: `p\n${'x'.repeat(400)}`,
        question: 'Bump it?',
        entities: Array.from({ length: 20 }, (_, index) => `e${index}`),
        notes: ['one', 'two', 'three', 'four', ''],
        done: true,
      }),
      'ignored',
    );
    expect(Array.from(clean.progress ?? '').length).toBe(160);
    expect(clean.question).toBe('Bump it?');
    expect(clean.entities).toHaveLength(12);
    expect(clean.notes).toEqual(['one', 'two', 'three']);
    expect(clean.done).toBe(false);
    expect(cleanCard('{"progress":"green","question":null,"done":true}', '')).toMatchObject({
      progress: 'green',
      question: null,
      done: true,
    });
  });

  it('reads the reply itself when the line is missing or broken', () => {
    expect(cleanCard(null, 'I fixed the lockfile. CI runs now.\n\nShould I merge it?')).toEqual({
      progress: 'I fixed the lockfile.',
      question: 'Should I merge it?',
      entities: [],
      notes: [],
      done: false,
    });
    expect(cleanCard('{not json', 'All good.')).toMatchObject({
      progress: 'All good.',
      question: null,
    });
    expect(cleanCard('{"notes":"not a list"}', '')).toMatchObject({ progress: null, notes: [] });
  });

  it('finds the numbers, keys, links, and paths a text names', () => {
    expect(
      entitiesOf(
        'See #229 and ORB-12, the run at https://ci.example.com/runs/9?x=1. Fix apps/gateway/src/store.ts and pnpm-lock.yaml, v1.2 is fine.',
      ),
    ).toEqual([
      'https://ci.example.com/runs/9?x=1',
      '#229',
      'ORB-12',
      'apps/gateway/src/store.ts',
      'pnpm-lock.yaml',
    ]);
    expect(entitiesOf('nothing here, just words')).toEqual([]);
  });

  it('tells the worker its session and the ones working beside it', () => {
    const text = sessionCardInstruction({ title: 'Fix CI', intent: 'make CI green' });
    expect(text).toMatch(
      /<<session-[0-9a-f]+>>\nSession: Fix CI\nGoal: make CI green\n<<\/session-/,
    );
    expect(sessionCardInstruction({ title: 'Fix CI', intent: '' })).not.toContain('Goal:');
    expect(text).toContain('SESSION: {"progress"');
    expect(siblingSessionsBlock([])).toBe('');
    const sibling = {
      title: 'Board dropdowns',
      entities: ['board-card.ts'],
    } as unknown as SessionRow;
    expect(siblingSessionsBlock([sibling])).toMatch(
      /<<sessions-[0-9a-f]+>>\n- "Board dropdowns" \(board-card\.ts\)\n<<\/sessions-/,
    );
  });
});

describe('when a session closes', () => {
  const now = new Date(at);
  const quietFor = (ms: number): string => new Date(now.getTime() - ms).toISOString();
  const due = (state: SessionRow['state'], done: boolean, ms: number) =>
    closeDue({ state, done, lastActivityAt: quietFor(ms) }, now);

  it('closes a done session after 15 minutes, an idle one after an hour, a waiting one after four', () => {
    expect(due('idle', true, 15 * 60_000 - 1)).toBeNull();
    expect(due('idle', true, 15 * 60_000)).toBe('done');
    expect(due('idle', false, idleCloseMs - 60_000)).toBeNull();
    expect(due('idle', false, idleCloseMs + 60_000)).toBe('idle');
    expect(due('waiting', false, waitingCloseMs - 60_000)).toBeNull();
    expect(due('waiting', false, waitingCloseMs + 60_000)).toBe('waiting');
  });

  it('never closes a session that works or is closed, and reads a bad date as not due', () => {
    expect(due('running', true, 10 * waitingCloseMs)).toBeNull();
    expect(due('closed', false, 10 * waitingCloseMs)).toBeNull();
    expect(closeDue({ state: 'idle', done: false, lastActivityAt: 'never' }, now)).toBeNull();
  });

  it('makes room with the idle session that moved least recently, then the oldest waiting one', () => {
    const row = (name: string, state: SessionRow['state'], ms: number): SessionRow =>
      ({ id: name, state, lastActivityAt: quietFor(ms) }) as unknown as SessionRow;
    const open = [
      row('run', 'running', 9_000_000),
      row('wait-old', 'waiting', 8_000_000),
      row('idle-new', 'idle', 1_000),
      row('idle-old', 'idle', 5_000_000),
    ];
    const free = (): boolean => false;
    expect(evictable(open, free, 5)).toBeNull();
    expect(evictable(open, free, 4)?.id).toBe('idle-old');
    expect(evictable(open, (name) => name.startsWith('idle'), 4)?.id).toBe('wait-old');
    expect(evictable([row('a', 'running', 1), row('b', 'running', 2)], free, 2)).toBeNull();
    expect(evictable(open, () => true, 4)).toBeNull();
  });
});

describe('forgetAgentSessions', () => {
  it('drops every stored chat and golem-session agent session', async () => {
    const store = await open();
    store.updateBot(botId, { agent: 'claude' });
    const session = start(store, 'Worker');
    const stored = { id: 'acp-1', seenSeq: 1, replySeq: 2 };
    store.saveAgentSession(botId, 'claude', store.agentGeneration(botId) ?? 0, stored);
    store.saveSessionAgent(session.id, 'claude', 0, stored);
    expect(store.getAgentSession(botId, 'claude')).not.toBeNull();
    expect(store.sessionAgent(session.id, 'claude', 0)).not.toBeNull();

    expect(store.forgetAgentSessions()).toBe(2);

    expect(store.getAgentSession(botId, 'claude')).toBeNull();
    expect(store.sessionAgent(session.id, 'claude', 0)).toBeNull();
    expect(store.forgetAgentSessions()).toBe(0);
  });
});
