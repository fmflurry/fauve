import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { AcpModelProvider } from './acp-provider.js';
import { botIntro, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';
import { parseUiSpec, splitInterfaces } from '@fauve/shared';
import {
  browserCardInstruction,
  interfaceInstruction,
  mailCardInstruction,
  mailLinkInstruction,
} from './model-context.js';
import {
  createUiMcp,
  uiGuide,
  uiGuideCall,
  uiServerName,
  uiSkillDescription,
  uiSkillFile,
  uiTriggerInstruction,
  writeUiSkill,
} from './ui-guide.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-ui-'));
const root = path.join(scratch, 'acp');
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const uiMcp = {
  type: 'http' as const,
  name: uiServerName,
  url: 'http://127.0.0.1:4937/v1/bots/ui-bot/ui-mcp/turn-1',
  headers: [{ name: 'Authorization', value: 'Bearer t' }],
};

type Shown = { prompt: string; mcpServers: { name: string }[] | null };

async function show(
  options: Partial<ConstructorParameters<typeof AcpModelProvider>[0]>,
  extra: Partial<ModelTurn>,
): Promise<Shown> {
  const acp = new AcpModelProvider({
    command: process.execPath,
    args: [fixture],
    root,
    log: () => undefined,
    ...options,
  });
  let text = '';
  for await (const chunk of acp.complete({
    botName: 'Nimbus',
    botId: 'ui-bot',
    messages: [{ role: 'user', content: 'SHOW one' }],
    ...extra,
  })) {
    if (typeof chunk === 'string') {
      text += chunk;
    }
  }
  return JSON.parse(text) as Shown;
}

describe('the fauve-ui schema out of the fixed instructions (ADR 0186)', () => {
  it('keeps the whole schema, fauve-app included, in the skill body and in ui_guide', () => {
    expect(uiGuide.startsWith(interfaceInstruction)).toBe(true);
    expect(uiGuide).toContain(browserCardInstruction);
    expect(uiGuide).toContain('```fauve-ui');
    expect(uiGuide).toContain('```fauve-app');
    expect(uiGuide).toContain("the place's own website if known");
    expect(uiGuide).toContain('📞 Appeler');
    expect(uiGuide).toContain('tel:+33');
    expect(uiGuide).toContain('E.164');
    expect(uiGuide).toContain(mailLinkInstruction);
    expect(uiGuide).toContain(mailCardInstruction);
    expect(mailLinkInstruction).toContain('"mail": {"messageId"');
    expect(mailLinkInstruction).toContain('webLink');
    expect(mailLinkInstruction).toContain('never make either up');
    expect(mailLinkInstruction).toContain('open-mail');
    expect(interfaceInstruction).toContain('mailto:; or mail, for an email');
    expect(uiSkillDescription).toContain('an email to open');
    expect(browserCardInstruction).toContain('Take control');
    expect(browserCardInstruction).toContain('wait until they release it');
    expect(browserCardInstruction).toContain('browser_reclaim');
    expect(uiGuide).toContain(mailCardInstruction);
    const file = uiSkillFile();
    expect(file.startsWith(`---\nname: fauve-ui\ndescription: ${uiSkillDescription}\n---\n`)).toBe(
      true,
    );
    expect(file).toContain(uiGuide);
  });

  it('says in the description and the short line to use it unasked, for every case', () => {
    for (const text of [uiSkillDescription, uiTriggerInstruction]) {
      expect(text).toContain('without being asked');
      for (const part of [
        'places (a map, one url per place)',
        'options to compare',
        'numbers the owner may adjust',
        'steps to tick off',
        'a calculation',
        'a chart',
        'a quiz',
        'a phone number',
        'a flagged email',
        'an email to open',
        'the owner driving your browser',
      ]) {
        expect(text).toContain(part);
      }
      expect(text.length).toBeLessThan(500);
    }
    expect(uiTriggerInstruction).toContain('ui_guide');
    expect(uiTriggerInstruction).not.toContain('{"title"');
  });

  it('teaches a button to stay off while a field is empty (ADR 0354)', () => {
    expect(interfaceInstruction).toContain('"disabled": "{name == \'\'}"');
  });

  it('teaches the mail button for a flagged email (ADR 0259)', () => {
    expect(interfaceInstruction).not.toContain('messageId');
    expect(uiSkillDescription).toContain('a flagged email (a mail button)');
    expect(uiTriggerInstruction).toContain('a flagged email');
    expect(mailCardInstruction).toContain('Message-ID');
    expect(mailCardInstruction).toContain('rfc822msgid');
    expect(mailCardInstruction).toContain('https only');
    expect(mailCardInstruction).toContain('Never open the owner');
    expect(mailCardInstruction).toContain('never offer a mailto: link');
    expect(mailCardInstruction).toContain('the mail app the owner picked for that device');
    expect(mailCardInstruction).toContain('Outlook by default');
    const block = splitInterfaces(mailCardInstruction).find((segment) => segment.kind === 'ui');
    expect(block?.kind === 'ui' ? block.spec?.nodes.map((node) => node.type) : null).toEqual([
      'mail',
    ]);
    const source = block?.kind === 'ui' ? block.source : '';
    expect(parseUiSpec(source)?.nodes[0]?.props['messageId']).toBe('CAJ8x+Yq=abc@mail.gmail.com');
  });

  it('writes the skill in the bot folder and rewrites it when it differs', () => {
    const cwd = path.join(scratch, 'skill-bot');
    expect(writeUiSkill(cwd)).toBe(true);
    const file = path.join(cwd, '.claude', 'skills', 'fauve-ui', 'SKILL.md');
    expect(readFileSync(file, 'utf8')).toBe(uiSkillFile());
    writeFileSync(file, 'tampered');
    expect(writeUiSkill(cwd)).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(uiSkillFile());
  });

  it('gives a Claude golem the skill and no schema in its instructions', async () => {
    const shown = await show({ uiSkill: true, env: { FAKE_ACP_HTTP_MCP: '1' } }, { uiMcp });
    expect(shown.prompt).toContain('You are Nimbus');
    expect(shown.prompt).not.toContain(interfaceInstruction);
    expect(shown.prompt).not.toContain(uiTriggerInstruction);
    expect(shown.prompt).not.toContain('```fauve-ui');
    expect(shown.mcpServers?.map((server) => server.name)).not.toContain(uiServerName);
    const file = path.join(root, 'ui-bot', '.claude', 'skills', 'fauve-ui', 'SKILL.md');
    expect(readFileSync(file, 'utf8')).toBe(uiSkillFile());
  });

  it('gives any other agent the short line and the fauve-ui server instead of the schema', async () => {
    const shown = await show({ env: { FAKE_ACP_HTTP_MCP: '1' } }, { uiMcp });
    expect(shown.prompt).toContain(uiTriggerInstruction);
    expect(shown.prompt).not.toContain(interfaceInstruction);
    expect(shown.prompt).not.toContain('```fauve-ui');
    expect(shown.mcpServers?.map((server) => server.name)).toContain(uiServerName);
  });

  it('keeps the whole schema for an agent that cannot start an HTTP server', async () => {
    const shown = await show({}, { uiMcp });
    expect(shown.prompt).toContain(interfaceInstruction);
    expect(shown.prompt).not.toContain(uiTriggerInstruction);
  });

  it('keeps the whole schema in the intro of a provider with no tools', () => {
    expect(botIntro({ botName: 'Nimbus', botDescription: null })).toContain(interfaceInstruction);
  });

  it('returns the schema from ui_guide', async () => {
    const mcp = createUiMcp('http://127.0.0.1:4937');
    const attached = mcp.attach('ui-bot');
    expect(attached.server.name).toBe(uiServerName);
    expect(attached.server.url).toBe(
      `http://127.0.0.1:4937/v1/bots/ui-bot/ui-mcp/${attached.turn}`,
    );
    const auth = attached.server.headers[0]?.value;
    expect(mcp.authorized('ui-bot', auth, attached.turn)).toBe(true);
    expect(mcp.authorized('other-bot', auth, attached.turn)).toBe(false);
    const listed = (await mcp.answer('ui-bot', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })) as { result: { tools: { name: string }[] } };
    expect(listed.result.tools.map((tool) => tool.name)).toEqual(['ui_guide']);
    const called = (await mcp.answer('ui-bot', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'ui_guide', arguments: {} },
    })) as { result: { content: { text: string }[]; isError: boolean } };
    expect(called.result.isError).toBe(false);
    expect(called.result.content[0]?.text).toBe(uiGuide);
    const unknown = (await mcp.answer('ui-bot', {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'other' },
    })) as { result: { isError: boolean } };
    expect(unknown.result.isError).toBe(true);
  });

  it('lets ui_guide run with no card, and nothing titled like it that carries arguments', () => {
    const fit = { server: uiServerName, tool: 'ui_guide' };
    expect(uiGuideCall('other', { title: 'mcp__fauve-ui__ui_guide', rawInput: {} })).toEqual(fit);
    expect(uiGuideCall('other', { title: 'fauve-ui_ui_guide' })).toEqual(fit);
    expect(
      uiGuideCall('other', {
        title: 'ui_guide (fauve-ui MCP Server)',
        _meta: { 'gemini-cli': { mcp: { server_name: 'fauve-ui', tool_name: 'ui_guide' } } },
      }),
    ).toEqual(fit);
    expect(
      uiGuideCall('other', { title: 'mcp__fauve-ui__ui_guide', rawInput: { command: 'rm' } }),
    ).toBeNull();
    expect(uiGuideCall('other', { title: 'fauve-ui_ui_guide' }, [{ command: 'rm' }])).toBeNull();
    expect(uiGuideCall('execute', { title: 'mcp__fauve-ui__ui_guide' })).toBeNull();
    expect(uiGuideCall('other', { title: 'mcp__fauve-ui__ui_guide_more' })).toBeNull();
    expect(
      uiGuideCall('other', {
        title: 'x',
        _meta: { 'gemini-cli': { mcp: { server_name: 'fauve-notes', tool_name: 'ui_guide' } } },
      }),
    ).toBeNull();
  });
});

describe('the fauve-ui route', () => {
  it("gives an ACP golem's turn the server, and answers ui_guide with its token only", async () => {
    const store = openBotStore(path.join(scratch, `fauve-${crypto.randomUUID()}.sqlite`));
    store.createBot({ id: 'ui-bot', name: 'Nimbus', createdAt: '2026-11-30T10:00:00.000Z' });
    const mcp = createUiMcp('http://127.0.0.1:0');
    let listening = '';
    const answers: { status: number; text: string }[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        const server = turn.uiMcp;
        const url = (server?.url ?? '').replace('http://127.0.0.1:0', listening);
        const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ui_guide' } };
        for (const authorization of [server?.headers[0]?.value ?? '', 'Bearer device-token']) {
          const reply = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization },
            body: JSON.stringify(call),
          });
          answers.push({
            status: reply.status,
            text:
              reply.status === 200
                ? ((await reply.json()) as { result: { content: { text: string }[] } }).result
                    .content[0]!.text
                : '',
          });
        }
        yield 'done';
      },
    };
    const server: Server = createGatewayServer({
      store,
      provider,
      corsOrigin: 'http://localhost:4200',
      ids: () => crypto.randomUUID(),
      clock: () => new Date(),
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      token: 'device-token',
      uiMcp: mcp,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    listening = `http://127.0.0.1:${address.port}`;
    try {
      const reply = await fetch(`${listening}/v1/bots/ui-bot/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer device-token' },
        body: JSON.stringify({ content: 'show me places' }),
      });
      await reply.text();
      expect(answers).toEqual([
        { status: 200, text: uiGuide },
        { status: 401, text: '' },
      ]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    }
  });
});

it('only sends the catalogue to agents able to retrieve a deferred skill, including Claude', async () => {
  const turn = {
    uiMcp,
    context: 'complete skill body',
    skillCatalogue: { context: 'catalogue preview', contextSections: [] },
  };
  const supported = await show({ uiSkill: true, env: { FAKE_ACP_HTTP_MCP: '1' } }, turn);
  expect(supported.prompt).toContain('catalogue preview');
  expect(supported.prompt).not.toContain('complete skill body');
  expect(supported.mcpServers?.map((item) => item.name)).toContain(uiServerName);
  expect((await show({}, turn)).prompt).toContain('complete skill body');
});

it('provides deferred skills only on their active golem turn', async () => {
  const mcp = createUiMcp('http://127.0.0.1:4937');
  const attached = mcp.attach('a', undefined, (name) =>
    name === 'recipes' ? 'recipe text' : undefined,
  );
  const read = (id: string) =>
    mcp.answer(
      id,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'read_skill', arguments: { name: 'recipes' } },
      },
      attached.turn,
    );
  expect(JSON.stringify(await read('a'))).toContain('recipe text');
  expect(JSON.stringify(await read('b'))).not.toContain('recipe text');
  attached.leave();
  expect(JSON.stringify(await read('a'))).not.toContain('recipe text');
});

it('only exposes the named capability on its original turn', async () => {
  const mcp = createUiMcp('http://127.0.0.1:4937');
  const route = mcp.attach('a', undefined, undefined, new Map([['cards', 'private guide']]));
  const read = async (id: string, name: string) =>
    JSON.stringify(
      await mcp.answer(
        id,
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'load_capability', arguments: { name } },
        },
        route.turn,
      ),
    );
  expect(await read('a', 'cards')).toContain('private guide');
  expect(await read('b', 'cards')).not.toContain('private guide');
  expect(await read('a', 'memory')).toContain('Capability unavailable');
  route.leave();
  expect(await read('a', 'cards')).not.toContain('private guide');
});
