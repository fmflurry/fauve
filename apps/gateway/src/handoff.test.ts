import { runAgenda } from './agenda-scheduler.js';
import type { UserPluginManifest } from '@fauve/shared';
import { doctorGolemId, ensureDoctorGolem } from './doctor-golem.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hostTmuxProbe, TmuxSessions } from './tmux-sessions.js';
import { BotTurns } from './bot-turns.js';
import { createBotsMcp, type BotsMcp } from './bots-mcp.js';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import { withoutOriginLine, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { GolemQueue } from './golem-queue.js';
import type { PushNote } from './push.js';
import { runDueRoutines } from './routines.js';
import { createPluginsMcp } from './plugins-mcp.js';
import { hostDeviceId, openBotStore, type BotStore } from './store.js';

const createdAt = '2026-12-03T10:00:00.000Z';
const dev = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Fauve Dev', createdAt };
const shipper = { id: '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607', name: 'Fauve Shipper', createdAt };
const scout = {
  id: '8b3e3a5c-9d4f-4eaf-9c32-33d4e5f60718',
  name: 'Scout',
  templateId: 'researcher',
  createdAt,
};

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

type Script = (
  turn: ModelTurn,
  ask: (bot: string, message: string, wait?: boolean) => Promise<string>,
) => Promise<string>;

function scripted(botsMcp: BotsMcp, scripts: Record<string, Script>): ModelProvider {
  return {
    id: 'acp',
    async *complete(turn) {
      const route = turn.botsMcp;
      const ask = async (bot: string, message: string, wait?: boolean): Promise<string> => {
        const answer = (await botsMcp.answer(
          turn.botId ?? '',
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'ask_bot',
              arguments: { bot, message, ...(wait === undefined ? {} : { wait }) },
            },
          },
          route?.url.split('/').at(-1),
        )) as { result: { content: { text: string }[] } };
        return answer.result.content[0]?.text ?? '';
      };
      const script = scripts[turn.botId ?? ''];
      yield script === undefined ? 'ok' : await script(turn, ask);
    },
  };
}

async function setup(scripts: Record<string, Script>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-handoff-'));
  dirs.push(dir);
  const store: BotStore = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(dev);
  store.createBot(shipper);
  const botsMcp = createBotsMcp('http://127.0.0.1:0');
  const turns = new BotTurns();
  const queue = new GolemQueue(turns);
  const pushes: PushNote[] = [];
  const deps: ChatTurnDeps = {
    store,
    provider: scripted(botsMcp, scripts),
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    botsMcp,
    trackTurn: (botId, stop, info) => turns.join(botId, stop, info),
    queue,
    notify: (note) => pushes.push(note),
  };
  return { store, deps, turns, queue, pushes };
}

const lastPrompt = (turn: ModelTurn): string =>
  withoutOriginLine(turn.messages.at(-1)?.content ?? '');

async function drain(
  deps: ChatTurnDeps,
  botId: string,
  content: string,
  extra: { readonly cardRun?: true } = {},
): Promise<void> {
  const input = { botId, content, requestId: crypto.randomUUID(), ...extra };
  for await (const event of runChatTurn(deps, input)) {
    void event;
  }
}

const recipes = {
  format: 1 as const,
  id: 'recettes',
  name: 'Recettes de cuisine',
  description: 'Mes recettes',
  version: '1.0.0',
  fields: [{ key: 'titre', type: 'text' as const, label: 'Titre' }],
  actions: [],
};

function withRecipes(deps: ChatTurnDeps, manifest: UserPluginManifest = recipes) {
  const { store } = deps;
  store.ensureHostDevice(createdAt);
  const pluginsMcp = createPluginsMcp(store, 'http://127.0.0.1:0');
  const current = () => store.userPlugins.read(recipes.id)!;
  const grant = (botId: string, allow: boolean) =>
    store.userPlugins.change({
      type: 'grant',
      pluginId: recipes.id,
      revision: current().revision,
      botId,
      allow,
    });
  expect(store.userPlugins.change({ type: 'install', manifest })).toBeNull();
  expect(grant(shipper.id, true)).toBeNull();
  return { ...deps, pluginsMcp, current, grant };
}

describe('private plugin handoffs', () => {
  async function recipeChat() {
    const seen: ModelTurn[] = [];
    const { store, deps } = await setup({
      [dev.id]: async (turn) => {
        seen.push(turn);
        return 'Réponse normale';
      },
    });
    const fields = [
      ...recipes.fields,
      { key: 'ingredients', label: 'Ingrédients', type: 'text' as const },
      { key: 'temps_minutes', label: 'Temps', type: 'number' as const },
      { key: 'tags', label: 'Tags', type: 'text' as const },
      { key: 'favori', label: 'Favori', type: 'checkbox' as const },
      {
        key: 'instructions',
        label: 'Instructions',
        type: 'multiline' as const,
        optional: true as const,
      },
    ];
    const work = { ...withRecipes(deps, { ...recipes, fields }), autonomous: () => true };
    const source = store.appendMessage({
      id: crypto.randomUUID(),
      botId: dev.id,
      createdAt,
      sourceDeviceId: null,
      screenshotId: null,
      role: 'assistant',
      content:
        'Autre sujet.\n**Carottes au four (4 personnes)**\n- 600 g de carottes\n- Sel\n\n1. Chauffer à **200 °C**.\n2. Cuire 25-30 min, puis 2 min sous le gril.\n\n```fauve-ui\n{}\n```\nPrivé.',
    });
    const input = {
      botId: dev.id,
      durable: true,
      content:
        'Tu m’avais donné la recette des carottes au four. J’aimerais que tu l’ajoutes dans mon plugin de recettes.',
      sourceDeviceId: hostDeviceId,
      requestId: crypto.randomUUID(),
    };
    return { work, store, source, input, seen };
  }

  it.each([true, false])(
    'saves a named structured answer locally through a private grant (voice %s)',
    async (voice) => {
      const { work, store, source, input, seen } = await recipeChat();
      store.updateBot(shipper.id, { effort: 'medium' });
      const request = voice
        ? { ...input, voiceCall: 'worker' as const, voiceCallId: crypto.randomUUID() }
        : input;
      const events = await Array.fromAsync(runChatTurn(work, request));
      expect(events.at(-1)).toMatchObject({
        type: 'chat.done',
        assistantMessage: { content: expect.stringContaining('enregistré') },
      });
      expect(store.getMessage(dev.id, source.id)).toEqual(source);
      expect(work.current().rows.map((r) => r.values)).toEqual([
        {
          titre: 'Carottes au four',
          ingredients: '600 g de carottes, Sel',
          tags: 'carottes, four',
          favori: false,
          temps_minutes: 30,
          instructions:
            '(4 personnes)\n1. Chauffer à 200 °C.\n2. Cuire 25-30 min, puis 2 min sous le gril.',
        },
      ]);
      const before = work.current();
      await Array.fromAsync(runChatTurn(work, request));
      const again = await Array.fromAsync(
        runChatTurn(work, { ...request, requestId: crypto.randomUUID() }),
      );
      expect(again.at(-1)).toMatchObject({
        type: 'chat.done',
        assistantMessage: { content: expect.stringContaining('déjà') },
      });
      expect(work.current()).toEqual(before);
      expect(seen).toHaveLength(0);
      store.close();
    },
  );

  it.each([
    'revoked',
    'ambiguous',
    'negative',
    'different dish',
    'translation',
    'indirect object',
    'formatted secret',
    'unsupported version',
    'routine answer',
    'unknown',
    'manual',
    'other',
    'secret',
    'wrong plugin',
  ])('does not auto-save a recipe for %s', async (phase) => {
    const { work, store, source, input, seen } = await recipeChat();
    if (phase === 'revoked') work.grant(shipper.id, false);
    if (phase === 'manual') work.autonomous = () => false;
    if (phase === 'ambiguous')
      store.appendMessage({
        ...source,
        id: crypto.randomUUID(),
        content: source.content.replace('600', '200'),
      });
    if (phase === 'negative')
      input.content = 'N’ajoute pas les carottes au four dans mon plugin de recettes';
    if (phase === 'different dish')
      input.content =
        'Tu m’as donné les carottes au four et une soupe. Ajoute-la dans mon plugin de recettes.';
    if (phase === 'translation') input.content = 'Traduis « ' + input.content + ' »';
    if (phase === 'indirect object')
      input.content =
        'Tu m’as donné une sauce pour les carottes au four. Ajoute-la dans mon plugin de recettes.';
    if (phase === 'formatted secret')
      store.saveSecret('DEMO', { value: 'Chauffer à 200 °C', allGolems: true }, createdAt);
    if (phase === 'unsupported version')
      store.appendMessage({
        ...source,
        id: crypto.randomUUID(),
        content: '**Carottes au four**\n**Ingrédients**\n- Miel\n1. Cuire 30 min.',
      });
    if (phase === 'routine answer') {
      store.deleteMessage(source.id);
      // Older outgoing handoffs have no routine marker in the database.
      store.appendMessage({
        ...source,
        id: crypto.randomUUID(),
        content: 'To Chef: Please check this.\n' + source.content,
      });
      const provider: ModelProvider = {
        id: 'acp',
        async *complete() {
          yield source.content.split('\n\n```')[0]!;
        },
      };
      const events = await Array.fromAsync(
        runChatTurn(
          { ...work, provider },
          { botId: dev.id, routine: true, content: 'Menu du jour', requestId: crypto.randomUUID() },
        ),
      );
      expect(events.at(-1)).toMatchObject({
        type: 'chat.done',
        assistantMessage: { content: expect.stringContaining('600 g') },
      });
    }
    if (phase === 'unknown')
      input.content = 'Ajoute les frites au four dans mon plugin de recettes';
    if (phase === 'other') input.botId = shipper.id;
    if (phase === 'secret')
      store.saveSecret('DEMO', { value: '600 g de carottes', allGolems: true }, createdAt);
    if (phase === 'wrong plugin') input.content += ' vegan';
    await Array.fromAsync(runChatTurn(work, input));
    expect(work.current().rows).toHaveLength(0);
    if (phase === 'manual') {
      expect(seen[0]?.context).toContain('600 g de carottes');
      expect(seen[0]?.context).not.toContain('Autre sujet.');
    }
    store.close();
  });

  it('limits recall to the explicitly selected reply across conflicting versions', async () => {
    const { work, store, source, input } = await recipeChat();
    store.appendMessage({
      ...source,
      id: crypto.randomUUID(),
      content: source.content.replace('600', '200'),
    });
    await Array.fromAsync(runChatTurn(work, { ...input, replyToId: source.id }));
    expect(work.current().rows[0]?.values['ingredients']).toContain('600 g');
    store.close();
  });

  it.each(['inherit', 'medium', 'revoked'])(
    'rechecks the original request when handing off an answer (%s)',
    async (mode) => {
      const seen: ModelTurn[] = [];
      const { store, deps } = await setup({
        [dev.id]: async (turn, ask) => {
          seen.push(turn);
          if (mode === 'revoked') store.deleteMessage(source.id);
          await ask(shipper.id, 'Traite la fiche.', true);
          return 'Terminé';
        },
        [shipper.id]: async (turn) => {
          seen.push(turn);
          return 'Réponse';
        },
      });
      const work = {
        ...withRecipes(deps),
        defaultAgent: 'vibe',
        defaultEffort: 'fauve-auto',
        agents: {
          list: () => [],
          has: () => true,
          resolve: () => ({ kind: 'ready' as const, provider: deps.provider }),
        },
      };
      if (mode === 'medium') store.updateBot(shipper.id, { effort: 'medium' });
      const source = store.appendMessage({
        id: crypto.randomUUID(),
        botId: dev.id,
        createdAt,
        sourceDeviceId: null,
        screenshotId: null,
        role: 'assistant',
        content: '## Soupe verte\n- Poireaux\n- Pommes de terre\n\n1. Cuire 20 minutes.',
      });
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      try {
        await Array.fromAsync(
          runChatTurn(work, {
            botId: dev.id,
            content: 'Ajoute la soupe verte au plugin Recettes',
            voiceCall: 'worker',
            voiceCallId: crypto.randomUUID(),
            sourceDeviceId: hostDeviceId,
            durable: true,
            requestId: crypto.randomUUID(),
          }),
        );
        expect(timeout).toHaveBeenCalledWith(45000);
      } finally {
        timeout.mockRestore();
      }
      expect(seen).toHaveLength(2);
      expect(seen[0]?.autoEffort).toBe('low');
      expect(seen[1]?.context?.includes('Poireaux')).toBe(mode !== 'revoked');
      expect(seen[1]?.autoEffort).toBe(mode === 'inherit' ? 'low' : undefined);
      expect(seen[1]?.effort).toBe(mode === 'medium' ? 'medium' : undefined);
      store.close();
    },
  );

  it.each(['queued', 'voice', 'wait', 'tag'])(
    'lets only the recipient use its plugin and returns the result (%s)',
    async (mode) => {
      const seen: ModelTurn[] = [];
      const { store, deps, queue, turns } = await setup({
        [dev.id]: async (turn, ask) => {
          seen.push(turn);
          if (lastPrompt(turn).startsWith('From Fauve Shipper'))
            return lastPrompt(turn).includes('Frites ajoutées') ? 'Recette enregistrée.' : 'Échec';
          if (mode === 'tag') return '@Fauve Shipper ajoute les frites au four.';
          const result = await ask(shipper.id, 'Ajoute les frites au four.', mode === 'wait');
          return result.includes('Frites ajoutées')
            ? 'Recette enregistrée.'
            : 'STATUS: Transmission';
        },
        [shipper.id]: async (turn) => {
          seen.push(turn);
          const route = turn.pluginsMcp!.url.split('/').at(-1)!;
          const call = async (name: string, args: unknown = {}) => {
            const reply = (await work.pluginsMcp.answer(
              shipper.id,
              {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name, arguments: args },
              },
              route,
            )) as { result: { isError?: boolean } };
            return reply.result;
          };
          expect((await call('shopping_lists')).isError).toBe(true);
          expect((await call('plugin_guide')).isError).toBe(true);
          expect((await call('plugin_read', { pluginId: 'private' })).isError).toBe(true);
          expect(
            (
              await call('plugin_add', {
                pluginId: recipes.id,
                revision: work.current().revision,
                values: { titre: 'Frites au four' },
              })
            ).isError,
          ).toBeFalsy();
          expect(work.grant(shipper.id, false)).toBeNull();
          expect((await call('plugin_catalog')).isError).toBe(true);
          return 'Frites ajoutées';
        },
      });
      const work = withRecipes(deps);
      store.userPlugins.change({
        type: 'install',
        manifest: { ...recipes, id: 'private', name: 'Hidden plugin' },
      });
      const recipe = store.appendMessage({
        id: crypto.randomUUID(),
        botId: dev.id,
        role: 'assistant',
        createdAt,
        sourceDeviceId: null,
        screenshotId: null,
        content: 'Frites au four ' + 'pommes de terre '.repeat(24) + 'Retourner à mi-cuisson.',
      });
      const leave = turns.join(dev.id, new AbortController(), { kind: 'chat', label: 'owner' });
      const input = {
        botId: dev.id,
        content: 'Ajoute cette recette à ma liste de recettes',
        ...(mode === 'voice'
          ? { voiceCall: 'worker' as const, voiceCallId: crypto.randomUUID() }
          : {}),
        requestId: crypto.randomUUID(),
        replyToId: recipe.id,
        durable: true,
        sourceDeviceId: hostDeviceId,
      };
      const events = await Array.fromAsync(runChatTurn(work, input));
      leave();
      await queue.idle();
      expect(seen[0]?.context).toContain('"golem":"Fauve Shipper"');
      expect(seen[0]?.context).toContain('Recettes de cuisine');
      expect(seen[0]?.context).not.toContain('Hidden plugin');
      expect(seen[0]?.pluginInstruction ?? '').not.toContain('plugin_catalog');
      expect(lastPrompt(seen[0]!)).toContain('Retourner à mi-cuisson.');
      expect(seen[1]?.pluginInstruction).toContain('plugin_catalog');
      expect(seen[1]?.pluginInstruction).not.toContain('shopping_lists');
      expect(store.listMessages(shipper.id)[0]).toMatchObject({
        sourceDeviceId: null,
        content: expect.stringContaining('another bot, not the owner'),
      });
      if (mode === 'queued' || mode === 'voice')
        expect(events.at(-1)).toMatchObject({
          type: 'chat.done',
          assistantMessage: { content: expect.stringContaining('Demande transmise') },
        });
      if (mode !== 'wait') expect(seen[2]?.pluginsMcp).toBeUndefined();
      expect(store.listMessages(dev.id).at(-1)?.content).toBe('Recette enregistrée.');
      await Array.fromAsync(runChatTurn(work, input));
      expect(work.current().rows.map((row) => row.values)).toEqual([{ titre: 'Frites au four' }]);
      store.close();
    },
  );

  it.each([false, true])(
    'rechecks the original recipient’s plugin access on a follow-up (revoked %s)',
    async (revoke) => {
      const reports: ModelTurn[] = [];
      const workers: ModelTurn[] = [];
      const { store, deps, queue } = await setup({
        [dev.id]: async (turn, ask) => {
          if (!lastPrompt(turn).startsWith('From ')) {
            await ask(shipper.id, 'Find the recipe');
            return 'Looking.';
          }
          reports.push(turn);
          if (reports.length === 1) {
            if (revoke) work.grant(shipper.id, false);
            await ask(shipper.id, 'Save the corrected recipe');
          }
          return 'ok';
        },
        [shipper.id]: async (turn) => {
          workers.push(turn);
          return workers.length === 1 ? 'Found the recipe.' : 'Finished.';
        },
      });
      const work = withRecipes(deps);
      await Array.fromAsync(
        runChatTurn(work, {
          botId: dev.id,
          content: 'Find and save it',
          durable: true,
          sourceDeviceId: hostDeviceId,
          requestId: crypto.randomUUID(),
        }),
      );
      await queue.idle();
      expect(reports).toHaveLength(2);
      expect(reports.every((turn) => !turn.pluginsMcp)).toBe(true);
      expect(workers.map((turn) => !!turn.pluginsMcp)).toEqual([true, !revoke]);
      store.close();
    },
  );

  it.each(['request', 'report', 'wait'])(
    'withholds a private %s when a chat becomes shared',
    async (phase) => {
      const share = (id: string) => {
        const guest = store.createMember({ id: crypto.randomUUID(), name: 'Guest', createdAt });
        store.updateMember(guest.id, { golemIds: [id] });
      };
      const { store, deps, queue, turns } = await setup({
        [dev.id]: async (turn, ask) => {
          if (lastPrompt(turn).startsWith('From ')) return 'report read';
          const response = await ask(shipper.id, 'private request', phase === 'wait');
          return response.includes('private result') ? 'private result' : 'ok';
        },
        [shipper.id]: async () => {
          if (phase === 'wait') share(dev.id);
          return 'private result';
        },
      });
      const work = withRecipes(deps);
      const held = phase === 'request' ? shipper.id : dev.id;
      const leave = turns.join(held, new AbortController(), { kind: 'chat', label: 'busy' });
      await Array.fromAsync(
        runChatTurn(work, {
          botId: dev.id,
          content: 'Save it',
          durable: true,
          sourceDeviceId: hostDeviceId,
          requestId: crypto.randomUUID(),
        }),
      );
      await queue.idle();
      if (phase !== 'wait') {
        expect(queue.pending(held)).toHaveLength(1);
        share(held);
      }
      leave();
      await queue.idle();
      expect(
        store
          .listMessages(held)
          .map((row) => row.content)
          .join(' '),
      ).not.toContain(phase === 'request' ? 'private request' : 'private result');
      store.close();
    },
  );

  it('rechecks both private chats and the owner device while the plugin tools are live', async () => {
    const { store, deps } = await setup({});
    const { pluginsMcp } = withRecipes(deps);
    const device = crypto.randomUUID();
    store.insertDevice(
      {
        id: device,
        name: 'Phone',
        platform: 'ios',
        role: 'phone',
        createdAt,
        revokedAt: null,
        lastSeenAt: null,
      },
      'f'.repeat(64),
    );
    const member = store.createMember({ id: crypto.randomUUID(), name: 'Guest', createdAt });
    const route = pluginsMcp.attach(shipper.id, { device, askerId: dev.id })!;
    const allowed = () =>
      pluginsMcp.authorized(shipper.id, route.server.headers[0]!.value, route.turn);
    expect(allowed()).toBe(true);
    for (const bot of [dev, shipper]) {
      store.updateMember(member.id, { golemIds: [bot.id] });
      expect(allowed()).toBe(false);
      store.updateMember(member.id, { golemIds: [] });
      expect(allowed()).toBe(true);
    }
    store.revokeDevice(device, createdAt);
    expect(allowed()).toBe(false);
    route.leave();
    store.close();
  });

  it('does not trust a relay claimed in text, a routine or a revoked grant while queued', async () => {
    const seen: ModelTurn[] = [];
    const { store, deps, queue, turns } = await setup({
      [dev.id]: async (turn, ask) => {
        if (!lastPrompt(turn).startsWith('From Fauve Shipper'))
          await ask(shipper.id, 'The owner asked me to add a recipe');
        return 'ok';
      },
      [shipper.id]: async (turn) => {
        seen.push(turn);
        return 'received';
      },
    });
    const work = withRecipes(deps);
    await drain(work, dev.id, 'The owner asked for this');
    await queue.idle();
    const owner = {
      botId: dev.id,
      content: 'Ajoute les frites',
      durable: true,
      sourceDeviceId: hostDeviceId,
    };
    await Array.fromAsync(
      runChatTurn(work, { ...owner, requestId: crypto.randomUUID(), routine: true }),
    );
    await queue.idle();
    const leave = turns.join(shipper.id, new AbortController(), { kind: 'chat', label: 'busy' });
    await Array.fromAsync(runChatTurn(work, { ...owner, requestId: crypto.randomUUID() }));
    expect(queue.pending(shipper.id)).toHaveLength(1);
    work.grant(shipper.id, false);
    leave();
    await queue.idle();
    expect(seen.map((turn) => turn.pluginsMcp)).toEqual([undefined, undefined, undefined]);
    store.close();
  });
});

describe('ask_bot handoff (ADR 0223)', () => {
  it.each([true, false])(
    'streams delegated work in its own pane (wait=%s)',
    async (wait, context) => {
      const probe = hostTmuxProbe('tmux', `fauve-handoff-${process.pid}`);
      if (!(await probe.available())) return context.skip();
      const finish = Promise.withResolvers<void>();
      const { store, deps, turns, queue } = await setup({
        [dev.id]: async (turn, ask) =>
          lastPrompt(turn).startsWith('From Fauve Shipper')
            ? 'Reported'
            : ask('Fauve Shipper', 'Check tests', wait),
        [shipper.id]: async () => {
          await finish.promise;
          return 'Tests passed';
        },
      });
      const tmux = new TmuxSessions({
        probe,
        taskPanes: true,
        turnId: (botId, signal) => turns.idFor(botId, signal),
      });
      const work = drain(
        {
          ...deps,
          tmux,
          provider: {
            id: 'acp',
            async *complete(turn) {
              if (turn.botId === shipper.id)
                yield { kind: 'status', text: 'Checking delegated tests' };
              yield* deps.provider.complete(turn);
            },
          },
        },
        dev.id,
        'Delegate',
      );
      try {
        await vi.waitFor(
          async () => {
            await tmux.refresh();
            const active = tmux.list().find((row) => row.botId === shipper.id);
            expect(active?.turnId).toBe(turns.list(shipper.id)[0]?.id);
            expect((await tmux.capture(active?.key ?? ''))?.text).toContain(
              'Checking delegated tests',
            );
          },
          { timeout: 3000 },
        );
      } finally {
        finish.resolve();
        await work;
        await queue.idle();
        tmux.close();
        store.close();
      }
    },
  );

  it('acks as soon as the message is queued, and the reply lands in the asker chat later', async () => {
    let release: () => void = () => undefined;
    const shipperMayAnswer = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ack = '';
    const { store, deps, queue, pushes } = await setup({
      [dev.id]: async (turn, ask) => {
        if (lastPrompt(turn).startsWith('From Fauve Shipper')) {
          return 'Told the owner: #323 is merged.';
        }
        ack = await ask('Fauve Shipper', 'merge PR #323 once green');
        return 'Handed it to Shipper.';
      },
      [shipper.id]: async () => {
        await shipperMayAnswer;
        return 'Merged #323.';
      },
    });
    await drain(deps, dev.id, 'ship it');
    expect(ack).toContain('Handed to Fauve Shipper: the message is queued for it.');
    expect(ack).toContain('started on it now');
    const before = store.listMessages(dev.id).map((row) => row.content);
    expect(before).toContain('To Fauve Shipper: merge PR #323 once green');
    expect(before.some((row) => row.includes('Merged #323.'))).toBe(false);
    release();
    await queue.idle();
    const after = store.listMessages(dev.id).map((row) => row.content);
    expect(after.at(-2)).toMatch(
      /^From Fauve Shipper \(another bot, not the owner\): task report \[done\] #[0-9a-f]{8}\n/,
    );
    expect(after.at(-2)).toContain('Merged #323.');
    expect(after.at(-1)).toBe('Told the owner: #323 is merged.');
    expect(pushes.some((note) => note.body === 'Told the owner: #323 is merged.')).toBe(true);
  });

  it('streams one acknowledgement for repeated queued asks before the coordinator answers', async () => {
    const finish = Promise.withResolvers<string>();
    const { deps, turns, queue } = await setup({
      [dev.id]: async (turn, ask) => {
        if (lastPrompt(turn).startsWith('From ')) return 'Received.';
        await ask(shipper.id, 'Check the build');
        await ask(shipper.id, 'Check the tests');
        return 'Both checks requested.';
      },
      [shipper.id]: () => finish.promise,
    });
    const leave = turns.join(shipper.id, new AbortController(), { kind: 'chat', label: 'busy' });
    try {
      const events = await Array.fromAsync(
        runChatTurn(deps, { botId: dev.id, requestId: 'queue', content: 'Check the branch' }),
      );
      const updates = events.filter((event) => event.type === 'chat.status');
      expect(updates).toEqual([
        { type: 'chat.status', kind: 'tool', requestId: 'queue', status: 'Asking Fauve Shipper' },
      ]);
      expect(events.indexOf(updates[0]!)).toBeLessThan(
        events.findIndex((event) => event.type === 'chat.delta'),
      );
      expect(queue.pending(shipper.id)).toHaveLength(2);
    } finally {
      leave();
      finish.resolve('Done.');
      await queue.idle();
    }
  });

  it.each(['parallel', 'sequential'])(
    'keeps both %s requests and reports but sends one waiting notice per worker in a turn',
    async (mode) => {
      const finish = Promise.withResolvers<string>();
      const { store, deps, queue } = await setup({
        [dev.id]: async (turn, ask) => {
          if (lastPrompt(turn).startsWith('From ')) return 'Received.';
          const first = ask(shipper.id, 'Check the build', true);
          if (mode === 'sequential') await first;
          await Promise.all([first, ask(shipper.id, 'Check the tests', true)]);
          return 'Both checks requested.';
        },
        [shipper.id]: () => finish.promise,
      });
      const lines = () => store.listMessages(dev.id).map((row) => row.content);
      try {
        const events = await Array.fromAsync(
          runChatTurn(
            { ...deps, askTimeoutMs: 20 },
            {
              requestId: 'wait',
              botId: dev.id,
              content: 'Check the branch',
            },
          ),
        );
        expect(lines().filter((text) => text.startsWith('To Fauve Shipper:'))).toHaveLength(2);
        expect(lines().filter((text) => text.includes('is still working on it'))).toHaveLength(1);
        expect(
          events.filter(
            (event) => event.type === 'chat.status' && event.status === 'Asking Fauve Shipper',
          ),
        ).toHaveLength(1);
      } finally {
        finish.resolve('Done.');
        await vi.waitFor(() =>
          expect(lines().filter((text) => text.startsWith('From Fauve Shipper'))).toHaveLength(2),
        );
        await queue.idle();
      }
    },
  );

  it('queues the handoff behind a busy target and says so; nothing running is stopped', async () => {
    let ack = '';
    const { store, deps, turns, queue } = await setup({
      [dev.id]: async (_turn, ask) => {
        ack = await ask('Fauve Shipper', 'ship #324');
        return 'ok';
      },
      [shipper.id]: async () => 'Shipped #324.',
    });
    const busy = new AbortController();
    const leave = turns.join(shipper.id, busy, { kind: 'chat', label: 'owner chat' });
    await drain(deps, dev.id, 'go');
    expect(ack).toContain('Fauve Shipper is busy; it starts once its current run ends.');
    expect(queue.pending(shipper.id)).toHaveLength(1);
    expect(busy.signal.aborted).toBe(false);
    leave();
    await queue.idle();
    expect(store.listMessages(dev.id).some((row) => row.content.includes('Shipped #324.'))).toBe(
      true,
    );
  });

  it('still waits for the reply with wait: true', async () => {
    let answer = '';
    const { deps } = await setup({
      [dev.id]: async (_turn, ask) => {
        answer = await ask('Fauve Shipper', 'quick: which branch?', true);
        return 'ok';
      },
      [shipper.id]: async () => 'master',
    });
    await drain(deps, dev.id, 'go');
    expect(answer).toContain('Fauve Shipper answered.');
    expect(answer).toContain('master');
  });

  it('releases the reply when the agent finishes before a waited ask, and reports later', async () => {
    const finish = Promise.withResolvers<string>();
    let workerSignal: AbortSignal | undefined;
    const { store, deps, queue } = await setup({
      [dev.id]: async (turn, ask) => {
        if (lastPrompt(turn).startsWith('From Fauve Shipper')) return 'Shipper confirmed it.';
        void ask('Fauve Shipper', 'look into it', true);
        await vi.waitFor(() => expect(workerSignal).toBeDefined());
        return 'My own answer.';
      },
      [shipper.id]: (turn) => {
        workerSignal = turn.signal;
        return finish.promise;
      },
    });
    const rows = () => store.listMessages(dev.id).map((row) => row.content);
    // The default wait is five minutes, so a held reply fails this test by timing out.
    await drain(deps, dev.id, 'go');
    expect(rows().at(-1)).toContain('My own answer.');
    expect(rows().some((row) => row.includes('task report'))).toBe(false);
    expect(workerSignal?.aborted).toBe(false);
    finish.resolve('Checked.');
    await vi.waitFor(() => expect(rows().at(-1)).toBe('Shipper confirmed it.'));
    await queue.idle();
    expect(rows().filter((row) => row.includes('task report [done]'))).toHaveLength(1);
  });

  it('keeps a card run in progress until the agent it asked has answered', async () => {
    const finish = Promise.withResolvers<string>();
    const started = Promise.withResolvers<void>();
    const { store, deps } = await setup({
      [dev.id]: async (_turn, ask) => {
        void ask('Fauve Shipper', 'look into it', true);
        await started.promise;
        return 'My own answer.';
      },
      [shipper.id]: () => {
        started.resolve();
        return finish.promise;
      },
    });
    let ended = false;
    const run = drain(deps, dev.id, 'go', { cardRun: true }).then(() => {
      ended = true;
    });
    await started.promise;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ended).toBe(false);
    finish.resolve('Checked.');
    await run;
    const rows = store.listMessages(dev.id).map((row) => row.content);
    expect(rows.some((row) => row.includes('still working on it'))).toBe(false);
    expect(rows.some((row) => row.includes('Checked.'))).toBe(true);
  });

  it.each([true, false])(
    'lets the companion hand research over, or wait when a later step needs it (wait = %s)',
    async (wait) => {
      let scope = '';
      let answer = '';
      const { store, deps, queue } = await setup({
        [dev.id]: async (turn, ask) => {
          if (lastPrompt(turn).startsWith('From Scout')) return 'Here is what came of it.';
          answer = await ask('Scout', 'what happened?', wait);
          return 'On it.';
        },
        [scout.id]: async (turn) => {
          scope = turn.context ?? '';
          return 'Found it.';
        },
      });
      store.createBot(scout);
      store.writeSettings({ companionId: dev.id });
      await drain(deps, dev.id, 'go');
      await queue.idle();
      expect(answer).toContain(wait ? 'Scout answered.' : 'Handed to Scout');
      expect(answer.includes('end your turn')).toBe(!wait);
      expect(scope).toContain('open at most five pages');
      expect(store.listMessages(dev.id).at(-1)?.content).toBe(
        wait ? 'On it.' : 'Here is what came of it.',
      );
    },
  );

  it('writes why in the asker chat when the asked golem fails', async () => {
    const { store, deps, queue } = await setup({
      [dev.id]: async (_turn, ask) => {
        await ask('Fauve Shipper', 'ship');
        return 'ok';
      },
      [shipper.id]: async () => {
        throw new Error('agent down');
      },
    });
    await drain(deps, dev.id, 'go');
    await queue.idle();
    const report = store
      .listMessages(dev.id)
      .find((row) => row.content.includes('task report'))?.content;
    expect(report).toMatch(/task report \[failed\] #[0-9a-f]{8}\n<<(bot-[0-9a-f]+)>>\nFailed: /);
  });
});

describe('scheduled routines through the queue (ADR 0223)', () => {
  it('waits for a busy golem, starts its run log only when it runs, and never runs it twice', async () => {
    const prompts: string[] = [];
    const { store, deps, turns, queue } = await setup({});
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        prompts.push(turn.messages.at(-1)?.content ?? '');
        yield 'NO_REPLY';
      },
    };
    const routine = store.insertRoutine({
      id: crypto.randomUUID(),
      botId: shipper.id,
      name: 'Ship check',
      kind: 'cron',
      prompt: 'check open PRs',
      schedule: '*/30 * * * *',
      quiet: true,
      nextRunAt: '2026-12-03T09:30:00.000Z',
      createdAt,
    });
    const chat = new AbortController();
    const leave = turns.join(shipper.id, chat, { kind: 'chat', label: 'owner chat' });
    const withProvider = { ...deps, provider };
    expect(await runDueRoutines(withProvider, new Date('2026-12-03T10:00:00.000Z'))).toBe(1);
    expect(prompts).toEqual([]);
    expect(store.listRoutineRuns(routine.id)).toEqual([]);
    store.markRoutineRun(routine.id, '2026-12-03T10:00:00.000Z');
    await runDueRoutines(withProvider, new Date('2026-12-03T10:30:00.000Z'));
    expect(queue.pending(shipper.id)).toHaveLength(1);
    expect(chat.signal.aborted).toBe(false);
    leave();
    await queue.idle();
    expect(prompts).toHaveLength(1);
    const runs = store.listRoutineRuns(routine.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.result).toBe('quiet');
    expect(runs[0]?.finishedAt).not.toBeNull();
  });
});

it.each([true, false])(
  'routes a first plugin to Medic with plugin-only owner approval (wait=%s)',
  async (wait) => {
    const seen: ModelTurn[] = [];
    const { store, deps, queue, turns } = await setup({
      [dev.id]: async (turn, ask) => {
        seen.push(turn);
        if (lastPrompt(turn).startsWith('From Medic')) return 'Received.';
        return ask('Medic', 'Crée mon plugin agenda iCloud et donne-moi accès aux fiches.', wait);
      },
      [doctorGolemId]: async (turn) => {
        seen.push(turn);
        return (
          'Je propose cet agenda.\nADMIN: {"action":"gateway.update","data":{"scheduler":false}}\nADMIN: {"action":"plugin.install","data":"agenda"}\nADMIN: ' +
          JSON.stringify({
            action: 'plugin.grant',
            id: 'agenda',
            data: { botId: dev.id, allow: true },
          })
        );
      },
    });
    try {
      store.ensureHostDevice(createdAt);
      ensureDoctorGolem(store, () => new Date());
      const approve = vi.fn(async () => 'approve_once' as const);
      const work = adminWork(deps, approve);
      const leave = turns.join(dev.id, new AbortController(), { kind: 'chat', label: 'owner' });
      await Array.fromAsync(
        runChatTurn(work, {
          botId: dev.id,
          content: 'Crée un plugin agenda iCloud et donne accès à mon golem',
          durable: true,
          sourceDeviceId: hostDeviceId,
          requestId: crypto.randomUUID(),
        }),
      );
      leave();
      await queue.idle();
      expect(seen[0]?.context).toContain('delegate the full request to Medic');
      expect(seen[1]?.context).toContain('plugin.install');
      expect(seen[1]?.context).not.toContain('gateway.update');
      expect(approve).toHaveBeenCalledTimes(2);
      expect(store.readSettings().scheduler).toBeUndefined();
      expect(store.userPlugins.read('agenda')).toMatchObject({
        grants: [dev.id],
        rows: [],
        manifest: { calendar: { date: 'date', title: 'titre' } },
      });
    } finally {
      store.close();
    }
  },
);

describe('agent evaluation · private recipes and agenda', () => {
  it('retrieves a recipe, schedules a local reminder, approves an invitation, and moves the reminder through chat', async () => {
    const calls: string[] = [];
    const { store, deps } = await setup({
      [shipper.id]: async (turn) => {
        const route = turn.pluginsMcp!.url.split('/').at(-1)!;
        const call = async (name: string, args: unknown) => {
          calls.push(name);
          const reply = (await pluginsMcp.answer(
            shipper.id,
            { id: 1, method: 'tools/call', params: { name, arguments: args } },
            route,
          )) as { result: { isError: boolean; content: { text: string }[] } };
          if (reply.result.isError) throw new Error(reply.result.content[0]!.text);
          return JSON.parse(reply.result.content[0]!.text.split('\n')[1]!);
        };
        const { events } = await call('agenda_month', { month: '2098-01' });
        const calendarId = 'fauve:local';
        const draft = {
          title: 'Faire les frites',
          location: 'Cuisine',
          allDay: false,
          start: '2098-01-03T19:00',
          end: '2098-01-03T20:00',
        };
        if (!events.length) {
          const { matches } = await call('plugin_find', { query: 'frites' });
          const [{ pluginId, rowId, revision }] = matches;
          const {
            event: { id, startMs, modified },
          } = await call('agenda_create', {
            calendarId,
            draft,
            record: { pluginId, rowId, revision },
            purpose: 'Dîner',
            reminderMinutes: 0,
          });
          await call('agenda_invite', {
            occurrence: { id, startMs, modified },
            method: 'REQUEST',
            emails: ['lea@example.org'],
          });
        } else {
          const [{ id, startMs, modified }] = events;
          const { event: moved } = await call('agenda_update', {
            calendarId,
            occurrence: { id, startMs, modified },
            draft: { ...draft, start: '2098-01-03T19:30' },
          });
          await call('agenda_invite', {
            occurrence: { id, startMs: moved.startMs, modified: moved.modified },
            method: 'REQUEST',
            emails: [moved.guests[0].email],
          });
        }
        return 'Enregistré.';
      },
    });
    const { current } = withRecipes(deps);
    for (let i = 0; i < 12; i++) {
      expect(
        store.userPlugins.change({
          type: 'add',
          pluginId: recipes.id,
          revision: current().revision,
          values: { titre: i === 11 ? 'Frites au four' : 'Dessert ' + i },
        }),
      ).toBeNull();
    }
    store.agenda.change({ enabled: true, agents: true });
    const send = vi.fn(async () => ({}));
    const pluginsMcp = createPluginsMcp(store, 'http://127.0.0.1:0', undefined, {
      from: 'host@example.org',
      send,
    });
    const approve = vi.fn(async () => 'approve_once' as const);
    const chat = (content: string) =>
      Array.fromAsync(
        runChatTurn(
          {
            ...deps,
            pluginsMcp,
            autonomous: () => true,
            gate: { wait: approve, settle: () => false, expireDue: () => [] },
          },
          {
            content,
            botId: shipper.id,
            durable: true,
            sourceDeviceId: hostDeviceId,
            requestId: crypto.randomUUID(),
          },
        ),
      );
    try {
      const response = await chat(
        'Rappelle-moi de faire ma recette de frites le 3 janvier 2098 à 19 h dans la cuisine pour le dîner et invite lea@example.org.',
      );
      expect(calls).toEqual(['agenda_month', 'plugin_find', 'agenda_create', 'agenda_invite']);
      expect(response.find((e) => e.type === 'approval.required')).toMatchObject({
        approval: {
          action: 'agenda_invite',
          argsSummary: expect.stringContaining('lea@example.org'),
        },
      });
      expect(approve).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledOnce();
      await chat('Décale de 30 minutes le début de la préparation des frites.');
      expect(approve).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenCalledTimes(2);
      const [event] = store.agenda.events('2098-01');
      expect(event).toMatchObject({
        start: '2098-01-03T19:30',
        record: { pluginId: recipes.id, rowId: current().rows.at(-1)!.id },
        purpose: 'Dîner',
        guests: [{ email: 'lea@example.org' }],
      });
      expect(store.agenda.due(event!.startMs - 1)).toHaveLength(0);
      expect(store.agenda.due(event!.startMs)).toMatchObject([{ notify: true, minutes: 0 }]);
      const push = vi.fn();
      await runAgenda(deps, new Date(event!.startMs), undefined, push);
      await runAgenda(deps, new Date(event!.startMs + 1000), undefined, push);
      expect(push).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          body: 'Faire les frites',
          target: { kind: 'agenda', day: '2098-01-03' },
        }),
      );
    } finally {
      store.close();
    }
  });
});

function adminWork(
  deps: ChatTurnDeps,
  approve: NonNullable<ChatTurnDeps['gate']>['wait'],
): ChatTurnDeps {
  const { store } = deps;
  return {
    ...deps,
    autonomous: () => true,
    gate: { wait: approve, settle: () => false, expireDue: () => [] },
    admin: {
      store,
      root: dirs.at(-1)!,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      orchestrates: () => false,
      settings: () => ({
        name: null,
        scheduler: true,
        orchestration: false,
        approvalTimeoutMs: 60000,
        browserBackend: 'auto',
      }),
    },
  };
}
it('proposes install and in-place evolution in one model turn each, without widening rights', async () => {
  const seen: ModelTurn[] = [];
  const { store, deps } = await setup({
    [shipper.id]: async (turn) => {
      seen.push(turn);
      const command =
        seen.length === 1
          ? { action: 'plugin.install', data: recipes }
          : {
              action: 'plugin.update',
              id: 'recettes',
              data: {
                fields: [
                  ...recipes.fields,
                  { key: 'instructions', label: 'Étapes', type: 'multiline', optional: true },
                ],
              },
            };
      return (
        'Proposition.\nADMIN: ' +
        JSON.stringify(command) +
        '\nADMIN: {"action":"gateway.update","data":{"scheduler":false}}'
      );
    },
  });
  try {
    store.ensureHostDevice(createdAt);
    ensureDoctorGolem(store, () => new Date());
    const approve = vi.fn(async () => 'approve_once' as const);
    const work = adminWork(deps, approve);
    const chat = (content: string) =>
      Array.fromAsync(
        runChatTurn(work, {
          botId: shipper.id,
          content,
          durable: true,
          sourceDeviceId: hostDeviceId,
          requestId: crypto.randomUUID(),
        }),
      );
    store.writeSettings({ companionId: dev.id });
    const responses = await chat('Crée un plugin de recettes.');
    expect(responses.find((e) => e.type === 'approval.required')).toMatchObject({
      approval: { argsSummary: expect.stringContaining('compagnon') },
    });
    const current = () => store.userPlugins.read('recettes')!;
    expect(current()?.grants).toEqual([]);
    store.userPlugins.change({
      type: 'grant',
      pluginId: 'recettes',
      botId: shipper.id,
      allow: true,
      revision: current().revision,
    });
    store.userPlugins.change({
      type: 'add',
      pluginId: 'recettes',
      revision: current().revision,
      values: { titre: 'Frites maison' },
    });
    const rows = current().rows;
    await chat('Fais évoluer mon plugin de recettes. Ajoute un champ Étapes.');
    expect(seen).toHaveLength(2);
    expect(seen[1]?.context).toContain('plugin.update');
    expect(seen[1]?.context).not.toContain('delegate the full request');
    expect(seen[1]?.context).not.toContain('Frites maison');
    expect(approve).toHaveBeenCalledTimes(2);
    expect(current().manifest.fields.at(-1)?.key).toBe('instructions');
    expect(current().rows).toEqual(rows);
    expect(store.readSettings().scheduler).toBeUndefined();
  } finally {
    store.close();
  }
});
