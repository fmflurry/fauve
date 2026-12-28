import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reasoningStatus } from './activity-status.js';
import { runChatTurn, type ChatTurnDeps, type ChatTurnInput } from './chat-turn.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { mentionInstruction } from './model-context.js';
import type { PushNote } from './push.js';
import { openBotStore, type BotStore } from './store.js';

const chief = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Chef des Golems',
  createdAt: '2026-11-09T10:00:00.000Z',
};
const doctor = { ...chief, id: '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Docteur Golem' };
let tick = 0;
const clock = (): Date => new Date(Date.UTC(2026, 10, 9, 10) + tick++);
const dirs: string[] = [];
const stores: BotStore[] = [];

afterEach(async () => {
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-tags-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(chief);
  store.createBot(doctor);
  stores.push(store);
  return store;
}

const scripted = (replies: Record<string, string>, turns: ModelTurn[]): ModelProvider => ({
  id: 'openai-compatible',
  async *complete(turn) {
    turns.push(turn);
    yield replies[turn.botId ?? ''] ?? 'ok';
  },
});

async function say(
  store: BotStore,
  replies: Record<string, string>,
  input: Partial<ChatTurnInput> = {},
): Promise<{ turns: ModelTurn[]; events: ServerEvent[] }> {
  const turns: ModelTurn[] = [];
  const deps: ChatTurnDeps = {
    store,
    provider: scripted(replies, turns),
    ids: () => crypto.randomUUID(),
    clock,
    log: () => undefined,
  };
  const events: ServerEvent[] = [];
  for await (const event of runChatTurn(deps, {
    botId: chief.id,
    content: 'get me a doctor',
    requestId: 'req-1',
    ...input,
  })) {
    events.push(event);
  }
  return { turns, events };
}

const contents = (store: BotStore, botId: string): string[] =>
  (store.listMessages(botId) ?? []).map((message) => message.content);

describe('bot tags', () => {
  it('asks a tagged bot with the whole reply, and its answer lands in the tagger chat', async () => {
    const store = await freshStore();
    const { events } = await say(store, {
      [chief.id]: 'On it. @Docteur Golem, please draft a bot.',
      [doctor.id]: 'Drafting now. @Chef des Golems thanks',
    });
    const doctorChat = contents(store, doctor.id);
    expect(doctorChat).toHaveLength(3);
    expect(doctorChat[0]).toMatch(/^From Chef des Golems \(another bot, not the owner\):\n/);
    expect(doctorChat[0]).toContain('On it. @Docteur Golem, please draft a bot.');
    expect(doctorChat[1]).toBe('Drafting now. @Chef des Golems thanks');
    expect(doctorChat[2]).toBe(
      'Tag not sent to Chef des Golems: already in this exchange; use ask_bot to reach it again.',
    );
    const chiefChat = contents(store, chief.id);
    expect(chiefChat).toHaveLength(3);
    expect(chiefChat[1]).toBe('On it. @Docteur Golem, please draft a bot.');
    expect(chiefChat[2]).toMatch(
      /^From Docteur Golem \(another bot, not the owner\): task report \[done\] #[0-9a-f]{8}\n/,
    );
    expect(chiefChat[2]).toContain('Drafting now.');
    expect(
      events.some(
        (event) => event.type === 'chat.status' && event.status === 'Échange avec Docteur Golem',
      ),
    ).toBe(true);
    const last = events.at(-1);
    expect(last?.type === 'chat.done' && last.assistantMessage.content).toBe(chiefChat[1]);
  });

  it('streams the stored tagging reply before the tagged bot answers', async () => {
    const store = await freshStore();
    const { events } = await say(store, {
      [chief.id]: 'On it. @Docteur Golem, please draft a bot.',
      [doctor.id]: 'Drafting now.',
    });
    const reply = store.listMessages(chief.id)?.[1];
    const shown = events.findIndex(
      (event) => event.type === 'chat.message' && event.message.id === reply?.id,
    );
    const asking = events.findIndex(
      (event) => event.type === 'chat.status' && event.status === 'Échange avec Docteur Golem',
    );
    expect(shown).toBeGreaterThanOrEqual(0);
    expect(shown).toBeLessThan(asking);
    expect(events.filter((event) => event.type === 'chat.message')).toHaveLength(1);
    const last = events.at(-1);
    expect(last?.type === 'chat.done' && last.assistantMessage.id).toBe(reply?.id);
  });

  it('streams a tagging reply the turn already stored mid-stream only once', async () => {
    const store = await freshStore();
    const provider: ModelProvider = {
      id: 'openai-compatible',
      async *complete(turn) {
        if (turn.botId === chief.id) {
          yield 'On it. @Docteur Golem, please draft a bot.';
          yield { kind: 'status', text: reasoningStatus };
        } else {
          yield 'Drafting now.';
        }
      },
    };
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      { store, provider, ids: () => crypto.randomUUID(), clock, log: () => undefined },
      { botId: chief.id, content: 'get me a doctor', requestId: 'req-1' },
    )) {
      events.push(event);
    }
    const reply = store.listMessages(chief.id)?.[1];
    expect(reply?.content).toBe('On it. @Docteur Golem, please draft a bot.');
    const rows = events.flatMap((event, index) =>
      event.type === 'chat.message' ? [{ index, id: event.message.id }] : [],
    );
    expect(rows.map((row) => row.id)).toEqual([reply?.id]);
    const asking = events.findIndex(
      (event) => event.type === 'chat.status' && event.status === 'Échange avec Docteur Golem',
    );
    expect(rows[0]?.index).toBeLessThan(asking);
    const last = events.at(-1);
    expect(last?.type === 'chat.done' && last.assistantMessage.id).toBe(reply?.id);
  });

  it('streams no extra row for a reply that tags no one', async () => {
    const store = await freshStore();
    const { events } = await say(store, { [chief.id]: 'Just me.' });
    expect(events.some((event) => event.type === 'chat.message')).toBe(false);
  });

  it('tells the tag rule where tags are delivered, and not in a quiet run', async () => {
    const store = await freshStore();
    const { turns } = await say(store, { [chief.id]: 'hello' });
    expect(turns[0]?.context).toContain(mentionInstruction);
    const quiet = await say(store, { [chief.id]: 'hello' }, { quiet: true, requestId: 'r2' });
    expect(quiet.turns[0]?.context).not.toContain(mentionInstruction);
  });

  it('never asks itself, an unknown bot, a tag in code, or from a quiet run', async () => {
    const store = await freshStore();
    await say(store, { [chief.id]: '@Chef des Golems and @Nobody' });
    await say(
      store,
      { [chief.id]: 'Write `@Docteur Golem`\n```\n@Docteur Golem\n```' },
      { requestId: 'r2' },
    );
    await say(store, { [chief.id]: '@Docteur Golem' }, { quiet: true, requestId: 'r3' });
    expect(contents(store, doctor.id)).toEqual([]);
  });

  it('says in the chat when a tag targets a golem already in the exchange', async () => {
    const store = await freshStore();
    await say(
      store,
      { [chief.id]: 'Thanks. @Docteur Golem again, and @Chef des Golems too.' },
      { botChain: [doctor.id, chief.id] },
    );
    expect(contents(store, doctor.id)).toEqual([]);
    const chat = contents(store, chief.id);
    expect(chat).toContain(
      'Tag not sent to Docteur Golem: already in this exchange; use ask_bot to reach it again.',
    );
    expect(chat).toContain(
      'Tag not sent to Chef des Golems: already in this exchange; use ask_bot to reach it again.',
    );
  });

  it('reports failed when the tagged golem stops on a tool without a report', async () => {
    const store = await freshStore();
    const turns: ModelTurn[] = [];
    const deps: ChatTurnDeps = {
      store,
      provider: {
        id: 'openai-compatible',
        async *complete(turn) {
          turns.push(turn);
          if (turn.botId === doctor.id) {
            yield { kind: 'status', text: 'Researching relevant tools' };
          } else {
            yield 'On it. @Docteur Golem, please look.';
          }
        },
      },
      ids: () => crypto.randomUUID(),
      clock,
      log: () => undefined,
    };
    for await (const _event of runChatTurn(deps, {
      botId: chief.id,
      content: 'go',
      requestId: 'req-1',
    })) {
      // drained
    }
    const report = contents(store, chief.id).find((row) => row.includes('task report'));
    expect(report).toMatch(/task report \[failed\] #[0-9a-f]{8}/);
    expect(report).toContain('without reporting what came of it');
  });

  describe('a tagged bot that works past the wait', () => {
    function slowDoctor(): {
      provider: ModelProvider;
      release: () => void;
      started: Promise<void>;
      doctorSignal: () => AbortSignal | undefined;
    } {
      let release = (): void => undefined;
      let begin = (): void => undefined;
      const started = new Promise<void>((resolve) => {
        begin = resolve;
      });
      let doctorSignal: AbortSignal | undefined;
      const provider: ModelProvider = {
        id: 'openai-compatible',
        async *complete(turn) {
          if (turn.botId === chief.id) {
            yield 'Big job. @Docteur Golem, please open a PR.';
            return;
          }
          doctorSignal = turn.signal;
          begin();
          await new Promise<void>((resolve, reject) => {
            release = resolve;
            turn.signal?.addEventListener('abort', () => reject(new Error('stopped')));
          });
          yield 'PR opened.';
        },
      };
      return { provider, release: () => release(), started, doctorSignal: () => doctorSignal };
    }

    it('keeps working after the wait and lands its answer in the tagger chat, with a push', async () => {
      const store = await freshStore();
      const doctor_ = slowDoctor();
      const pushes: PushNote[] = [];
      for await (const _event of runChatTurn(
        {
          store,
          provider: doctor_.provider,
          ids: () => crypto.randomUUID(),
          clock,
          log: () => undefined,
          askTimeoutMs: 20,
          notifyLater: (note) => pushes.push(note),
        },
        { botId: chief.id, content: 'go', requestId: 'req-1' },
      )) {
        // drained
      }
      expect(contents(store, chief.id)).toEqual([
        'go',
        'Big job. @Docteur Golem, please open a PR.',
        'Docteur Golem is still working on it; its report will land in this chat.',
      ]);
      expect(doctor_.doctorSignal()?.aborted).toBe(false);
      doctor_.release();
      await vi.waitFor(() => expect(contents(store, chief.id)).toHaveLength(4));
      expect(contents(store, chief.id)[3]).toMatch(
        /^From Docteur Golem \(another bot, not the owner\): task report \[done\][\s\S]*PR opened\./,
      );
      expect(pushes).toEqual([
        {
          title: chief.name,
          body: 'Docteur Golem: PR opened.',
          botId: chief.id,
          event: { kind: 'reply', asked: true },
        },
      ]);
    });

    it('keeps working when the client of the tagger leaves', async () => {
      const store = await freshStore();
      const doctor_ = slowDoctor();
      const client = new AbortController();
      void doctor_.started.then(() => client.abort());
      for await (const _event of runChatTurn(
        {
          store,
          provider: doctor_.provider,
          ids: () => crypto.randomUUID(),
          clock,
          log: () => undefined,
        },
        { botId: chief.id, content: 'go', requestId: 'req-1', signal: client.signal },
      )) {
        // drained
      }
      expect(doctor_.doctorSignal()?.aborted).toBe(false);
      doctor_.release();
      await vi.waitFor(() =>
        expect(contents(store, chief.id).at(-1)).toMatch(/^From Docteur Golem[\s\S]*PR opened\./),
      );
      expect(contents(store, chief.id).some((row) => row.startsWith('Tag not sent'))).toBe(false);
    });

    it('lands every tagged answer when the stream closes the turn as its client leaves', async () => {
      const store = await freshStore();
      const dev = { ...chief, id: '8f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Fauve Dev' };
      store.createBot(dev);
      const releases: (() => void)[] = [];
      const client = new AbortController();
      const provider: ModelProvider = {
        id: 'openai-compatible',
        async *complete(turn) {
          if (turn.botId === chief.id) {
            yield '@Docteur Golem and @Fauve Dev, go.';
            return;
          }
          client.abort();
          await new Promise<void>((resolve) => releases.push(resolve));
          yield `${turn.botId === dev.id ? 'Dev' : 'Doctor'} done.`;
        },
      };
      const pushes: PushNote[] = [];
      for await (const _event of runChatTurn(
        {
          store,
          provider,
          ids: () => crypto.randomUUID(),
          clock,
          log: () => undefined,
          notifyLater: (note) => pushes.push(note),
        },
        { botId: chief.id, content: 'go', requestId: 'req-1', signal: client.signal },
      )) {
        if (client.signal.aborted) {
          break;
        }
      }
      await vi.waitFor(() => expect(releases).toHaveLength(2));
      releases.forEach((release) => release());
      await vi.waitFor(() => expect(pushes).toHaveLength(2));
      const rows = contents(store, chief.id);
      expect(rows.some((row) => /^From Docteur Golem[\s\S]*Doctor done\./.test(row))).toBe(true);
      expect(rows.some((row) => /^From Fauve Dev[\s\S]*Dev done\./.test(row))).toBe(true);
    });

    it('refuses a second tag of a bot still working on an earlier one', async () => {
      const store = await freshStore();
      const doctor_ = slowDoctor();
      const deps: ChatTurnDeps = {
        store,
        provider: doctor_.provider,
        ids: () => crypto.randomUUID(),
        clock,
        log: () => undefined,
        askTimeoutMs: 10,
      };
      for await (const _event of runChatTurn(deps, {
        botId: chief.id,
        content: 'go',
        requestId: 'req-1',
      })) {
        // drained
      }
      for await (const _event of runChatTurn(deps, {
        botId: chief.id,
        content: 'again',
        requestId: 'req-2',
      })) {
        // drained
      }
      expect(contents(store, chief.id).at(-1)).toBe(
        'Tag not sent to Docteur Golem: Docteur Golem is still working on an earlier tag.',
      );
      expect(contents(store, doctor.id)).toHaveLength(1);
      doctor_.release();
      await vi.waitFor(() =>
        expect(contents(store, chief.id).at(-1)).toMatch(/^From Docteur Golem[\s\S]*PR opened\./),
      );
    });

    it('stops at the hand-off cap and says so in the tagger chat', async () => {
      const store = await freshStore();
      const doctor_ = slowDoctor();
      const pushes: PushNote[] = [];
      for await (const _event of runChatTurn(
        {
          store,
          provider: doctor_.provider,
          ids: () => crypto.randomUUID(),
          clock,
          log: () => undefined,
          askTimeoutMs: 5,
          handOffTimeoutMs: 500,
          notifyLater: (note) => pushes.push(note),
        },
        { botId: chief.id, content: 'go', requestId: 'req-1' },
      )) {
        // drained
      }
      await vi.waitFor(
        () =>
          expect(contents(store, chief.id).at(-1)).toMatch(
            /^From Docteur Golem \(another bot, not the owner\): task report \[failed\] #[0-9a-f]{8}\n<<(bot-[0-9a-f]+)>>\nFailed: it did not answer in time\n/,
          ),
        { timeout: 3000 },
      );
      const line = 'Docteur Golem could not finish the task: it did not answer in time.';
      expect(contents(store, chief.id)).toContain(
        'Docteur Golem is still working on it; its report will land in this chat.',
      );
      expect(pushes).toEqual([
        { title: chief.name, body: line, botId: chief.id, event: { kind: 'attention' } },
      ]);
    });
  });

  it('marks a durable request answered before the tagged bot answers', async () => {
    const store = await freshStore();
    let seen: string | null | undefined;
    const turns: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'openai-compatible',
      async *complete(turn) {
        turns.push(turn);
        if (turn.botId === doctor.id) {
          seen = store.getChatRequest(chief.id, 'req-1')?.replyId;
        }
        yield turn.botId === chief.id ? '@Docteur Golem go' : 'done';
      },
    };
    for await (const _event of runChatTurn(
      { store, provider, ids: () => crypto.randomUUID(), clock, log: () => undefined },
      { botId: chief.id, content: 'hi', requestId: 'req-1', durable: true },
    )) {
      // drained
    }
    const reply = (store.listMessages(chief.id) ?? [])[1];
    expect(seen).toBe(reply?.id);
  });
});
