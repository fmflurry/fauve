import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { AcpModelProvider, missedPreamble } from './acp-provider.js';
import { runChatTurn, type ChatTurnInput } from './chat-turn.js';
import { ensureDoctorGolem } from './doctor-golem.js';
import { botIntro, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { memoryInstruction, usedSkillInstruction } from './model-context.js';
import { openBotStore, type BotStore } from './store.js';
import { createUiMcp, uiSkillDescription, uiSkillName, uiTriggerInstruction } from './ui-guide.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-prompt-size-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const chef = { id: 'chef-des-golems', name: 'Chef des Golems' };
const at = '2026-11-30T08:00:00.000Z';

const memory = [
  'Camille runs Fauve on a test host and connects from a laptop and a phone.',
  'Camille prefers short answers in French, with the decision first.',
  'The Fauve repository is example/demo; master is the release branch.',
  'Each pull request bumps the version: feat minor, fix and perf patch.',
  'Camille reviews pull requests in the evening, after 19:00 local time.',
  'The board "Fauve" holds the roadmap; the board "Maison" holds home chores.',
  'Iris handles mail and calendar; Atlas handles travel; Pixel handles design.',
  'Never merge a pull request without Camille saying so.',
  'Weekly review is on Sunday at 18:00.',
  'Camille uses OpenCode Go for cheap golems and Claude for the Chef.',
  'The CI must pass format, lint, typecheck, build and tests on Node 22.',
  'Golem sessions rotate at 50,000 tokens.',
].join('\n');

const shared = [
  'Camille lives in Dijon, France.',
  'Camille works in a library as a catalog editor.',
  "Camille's partner is Sophie; their cat is called Pip.",
  'Camille speaks French and English.',
  'Camille is vegetarian.',
  'Camille cycles to work when it does not rain.',
  "Camille's birthday is on August 24.",
  'Camille prefers trains to planes in Europe.',
].join('\n');

const skills = [
  'triage-board',
  'review-pull-request',
  'weekly-review',
  'delegate-to-golem',
  'release-notes',
  'ci-failure',
  'adr-writing',
  'memory-hygiene',
  'session-orchestration',
  'bug-report',
  'version-bump',
  'morning-brief',
].map((name, index) => ({
  name,
  body: [
    `Use ${name} when the owner asks for it or the task clearly calls for it.`,
    '1. Read the board, the open pull requests, and the latest messages of the golems involved.',
    '2. Decide what matters today: blockers first, then what the owner asked for, then the rest.',
    '3. Hand each piece to the golem whose role fits, with every link and detail it needs.',
    '4. Report in a short list: what was done, what waits on the owner, and what comes next.',
    index % 3 === 0
      ? '5. Keep the language of the owner, and never invent a status the tools did not show.'
      : '',
  ]
    .filter((line) => line.length > 0)
    .join('\n'),
}));

const others = [
  ['iris', 'Iris', 'Mail and calendar: reads the inbox, drafts replies, plans meetings.'],
  ['atlas', 'Atlas', 'Travel: trains, hotels, itineraries, and the documents a trip needs.'],
  ['pixel', 'Pixel', 'Design: mockups, icons, and the look of the Fauve app.'],
  ['scribe', 'Scribe', 'Writing: ADRs, release notes, and documentation pages.'],
  ['sentinel', 'Sentinel', 'Watches CI, the Mac mini, and the gateway logs; reports failures.'],
  ['chef-cuisine', 'Cuistot', 'Recipes and weekly meal plans, vegetarian.'],
] as const;

function seeded(): BotStore {
  const store = openBotStore(path.join(scratch, `fauve-${crypto.randomUUID()}.sqlite`));
  ensureDoctorGolem(store, () => new Date(at));
  store.createBot({
    ...chef,
    createdAt: at,
    description:
      'Orchestrates the other golems: plans the work, hands each piece to the right golem, and keeps the board up to date.',
  });
  for (const [id, name, description] of others) {
    store.createBot({ id, name, description, createdAt: at });
  }
  store.writeMemory(chef.id, memory, at);
  store.writeSharedMemory(shared, at);
  for (const skill of skills) {
    store.saveSkill({ ...skill, createdAt: at });
    store.enableSkill(chef.id, skill.name);
  }
  return store;
}

type Measured = { prompt: string; turn: ModelTurn };

async function say(
  store: BotStore,
  content: string,
  options: Partial<ConstructorParameters<typeof AcpModelProvider>[0]>,
  input: Pick<ChatTurnInput, 'routine' | 'quiet'> = {},
): Promise<Measured> {
  const inner = new AcpModelProvider({
    command: process.execPath,
    args: [fixture],
    root: path.join(scratch, 'acp'),
    env: { FAKE_ACP_HTTP_MCP: '1' },
    log: () => undefined,
    ...options,
  });
  let seen: ModelTurn | null = null;
  const provider: ModelProvider = {
    id: 'acp',
    complete(turn) {
      if (turn.botId === chef.id) {
        seen = turn;
      }
      return inner.complete(turn);
    },
  };
  let reply = '';
  for await (const event of runChatTurn(
    {
      store,
      provider,
      ids: () => crypto.randomUUID(),
      clock: () => new Date(),
      sandboxRoot: path.join(scratch, 'sandbox'),
      workspaceRoot: path.join(scratch, 'workspaces'),
      sharedRoot: path.join(scratch, 'shared'),
      uiMcp: createUiMcp('http://127.0.0.1:0'),
    },
    { botId: chef.id, content, requestId: crypto.randomUUID(), ...input },
  )) {
    if (event.type === 'chat.done') {
      reply = event.assistantMessage.content;
    }
  }
  if (seen === null) {
    throw new Error('The provider was not called');
  }
  const missed = missedPreamble((seen as ModelTurn).agentSession?.missed ?? []);
  const prompt = (JSON.parse(reply) as { prompt: string }).prompt;
  return { prompt: missed.length > 0 ? prompt.replace(`${missed}\n\n`, '') : prompt, turn: seen };
}

const tokens = (text: string): number => Math.ceil(text.length / 4);
const joined = (parts: readonly string[]): string =>
  parts.filter((part) => part.length > 0).join('\n\n');

// Each turn starts an agent process, and ten of them took up to 20 s on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

describe('the prompt of a resumed turn, on a Chef des Golems context (ADR 0186)', () => {
  it('drops the context that did not change, and the fauve-ui schema', async () => {
    const message = 'SHOW Où en est la PR du board ?';
    const rows: Record<string, { chars: number; tokens: number }> = {};
    const dump: Record<string, string> = {};
    const record = (name: string, text: string): void => {
      rows[name] = { chars: text.length, tokens: tokens(text) };
      dump[name] = text;
    };

    for (const [agent, options] of [
      ['claude', { uiSkill: true }],
      ['opencode', {}],
    ] as const) {
      const store = seeded();
      const first = await say(store, 'SHOW bonjour', options);
      expect(first.turn.context).toContain('Skill morning-brief');
      expect(first.turn.context).toContain('Pixel');
      const second = await say(store, message, options);
      const before = joined([second.turn.context ?? '', message]);
      record(`${agent}: resumed, nothing changed, before`, before);
      record(`${agent}: resumed, nothing changed, after`, second.prompt);
      expect(second.prompt).toBe(`Message sent from: unknown origin\n\n${message}`);
      store.writeMemory(chef.id, `${memory}\nCamille has a new laptop.`, at);
      const third = await say(store, message, options);
      record(`${agent}: resumed, after a new memory, after`, third.prompt);
      expect(third.prompt).toContain('Camille has a new laptop.');
      expect(third.prompt).not.toContain('Skill ');
      const intro = { botName: chef.name, botDescription: null, mcpServers: [] };
      record(`${agent}: new session intro, before`, botIntro(intro));
      record(
        `${agent}: new session intro, after`,
        agent === 'claude'
          ? joined([botIntro(intro, ''), `${uiSkillName}: ${uiSkillDescription}`])
          : botIntro(intro, uiTriggerInstruction),
      );
      for (const quiet of [true, false]) {
        const run = await say(store, 'SHOW Check the inbox', options, { routine: true, quiet });
        record(`${agent}: ${quiet ? 'quiet' : 'regular'} routine`, run.prompt);
        expect(run.prompt).toContain(memory);
        expect(run.prompt).toContain(shared);
        expect(run.prompt).toContain('Skill morning-brief');
        expect(run.prompt).toContain(usedSkillInstruction);
        expect(run.prompt).not.toContain(memoryInstruction);
        expect(run.prompt).not.toContain('LEARN SKILL:');
        expect(run.prompt).toContain('approval-required');
        expect(run.prompt).toContain('do not call that server');
        expect(run.prompt.includes('If nothing needs the user, reply with exactly NO_REPLY.')).toBe(
          quiet,
        );
        expect(run.prompt.includes('ADD MCP:')).toBe(!quiet);
        expect(run.prompt.includes('UPDATE BOT:')).toBe(!quiet);
        expect(run.prompt.length).toBeLessThan(quiet ? 16_000 : 20_500);
      }
      store.close();
    }

    process.stdout.write(
      ['| Prompt | Characters | Tokens (≈ chars/4) |', '| --- | ---: | ---: |']
        .concat(
          Object.entries(rows).map(
            ([name, row]) => `| ${name} | ${row.chars.toLocaleString('en-US')} | ${row.tokens} |`,
          ),
        )
        .join('\n') + '\n',
    );
    const out = process.env['FAUVE_PROMPT_SIZE_OUT'];
    if (out !== undefined && out.length > 0) {
      writeFileSync(out, JSON.stringify(dump, null, 2));
    }
    const claudeBefore = rows['claude: resumed, nothing changed, before']!.tokens;
    const claudeAfter = rows['claude: resumed, nothing changed, after']!.tokens;
    expect(claudeAfter).toBeLessThan(claudeBefore / 20);
    expect(rows['claude: new session intro, after']!.tokens).toBeLessThan(
      rows['claude: new session intro, before']!.tokens - 500,
    );
    expect(rows['opencode: new session intro, after']!.tokens).toBeLessThan(
      rows['opencode: new session intro, before']!.tokens - 500,
    );
  });
});

it('defers a long optional skill in a fresh routine and keeps essential skills available', async () => {
  const store = seeded();
  const body =
    'Quarterly export steps. ' + 'Long procedure. '.repeat(190) + 'end of optional guide';
  store.saveSkill({ name: 'export_steps', body, createdAt: at });
  store.enableSkill(chef.id, 'export_steps');
  const prompt = async () =>
    (await say(store, 'SHOW queue', { uiSkill: true }, { routine: true, quiet: true })).prompt;
  const full = await prompt();
  store.autonomy.edit(chef.id, {
    kind: 'golem',
    policy: { deferredSkills: ['export_steps'], nightlyReview: false, dailyTokens: 0 },
  });
  const compact = await prompt();
  expect(full).toContain('end of optional guide');
  expect(compact).not.toContain('end of optional guide');
  expect(compact).toContain('read_skill');
  expect(compact).toContain('Skill morning-brief');
  expect(full.length - compact.length).toBeGreaterThan(2700);
  store.close();
});

it.each([true, false])('restores deferred guides after a greeting (HTTP MCP: %s)', async (http) => {
  const store = seeded();
  const reference = seeded();
  // Have the fixture echo the prompt without changing the owner message.
  for (const db of [store, reference]) db.writeMemory(chef.id, memory + ' SHOW', at);
  const options = { env: http ? { FAKE_ACP_HTTP_MCP: '1' } : {} };
  try {
    const { prompt } = await say(store, 'test', options);
    const { prompt: full } = await say(reference, 'tests', options);
    expect(full).toContain('Cuistot');
    expect(full).not.toContain('load_capability');
    expect(prompt).not.toContain('Cuistot');
    expect(prompt.includes('load_capability')).toBe(http);
    expect(prompt).toContain("never counts as the owner's approval");
    expect(prompt).toContain(memory);
    expect(prompt).toContain(shared);
    expect(prompt).toContain('Skill morning-brief');
    expect(prompt.length).toBeLessThan(full.length * 0.85);
    const follow = await say(store, 'SHOW the available golems', options);
    expect(follow.prompt).toContain('Cuistot');
    expect(follow.prompt).not.toContain('load_capability');
    if (!http) expect(follow.prompt).toContain('Add a fauve-ui block on your own for places');
    process.stdout.write(
      'Greeting (HTTP MCP ' + http + ') chars: ' + prompt.length + ' vs ' + full.length + '\n',
    );
  } finally {
    store.close();
    reference.close();
  }
});

it('keeps task guides when a non-HTTP agent can receive a steer during a greeting', async () => {
  const store = seeded();
  store.writeMemory(chef.id, memory + ' SHOW', at);
  try {
    const { prompt } = await say(store, 'test', { env: { FAKE_ACP_STEER: '1' } });
    expect(prompt).toContain('Cuistot');
    expect(prompt).toContain('Add a fauve-ui block on your own for places');
  } finally {
    store.close();
  }
});
