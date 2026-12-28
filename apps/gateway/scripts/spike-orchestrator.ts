import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AcpModelProvider } from '../src/acp-provider.js';
import { knownAgents } from '../src/agent-catalog.js';
import { resolveOnPath } from '../src/path-lookup.js';
import { parseRouteLine, routerInstructions, routerPrompt } from '../src/session-router.js';
import type { SessionRow } from '../src/session-store.js';
import { WarmAgents, routerWarmKey } from '../src/warm-agents.js';

const medianGateMs = 2_000;
const p95GateMs = 3_500;

function flag(name: string): string | null {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? null : (process.argv[at + 1] ?? null);
}

const agentId = flag('agent') ?? 'claude';
const model = flag('model');
const turns = Math.min(Math.max(Number(flag('turns') ?? 12) || 12, 3), 40);
const entry = knownAgents.find((agent) => agent.id === agentId);
const command =
  entry === undefined ? null : resolveOnPath(entry.command, process.env['PATH'] ?? '');
if (entry === undefined || command === null) {
  process.stdout.write(`FAIL: the ${agentId} agent is not installed on this host\n`);
  process.exit(1);
}

const now = new Date();
const jobs = [
  [
    'Fix CI on #229',
    'make CI green on PR #229',
    'npm ci fails on the lockfile',
    '#229 pnpm-lock.yaml',
  ],
  [
    'Board dropdowns',
    'dropdowns close on scroll',
    'found the overlay scroll strategy',
    'board-card.ts',
  ],
  ['Weekly report', 'draft the weekly status report', 'sent v2', 'report.md'],
  ['Rename board columns', 'rename the columns', 'renamed two of six', 'boards.ts'],
  ['Push notifications', 'push fails on iOS', 'the VAPID subject was wrong', 'push.ts'],
  ['Voice model update', 'move to the new Parakeet build', 'downloaded, not wired', 'voice.ts'],
  ['Provider usage meter', 'show the weekly window', 'reads /api/oauth/usage', 'provider-usage.ts'],
  ['Tailscale serve doc', 'document tailscale serve', 'draft written', 'README.md'],
  ['Flaky store test', 'store.test.ts fails 1 in 20', 'busy_timeout raised', 'store.test.ts'],
  ['Theme contrast', 'Dracula fails AA on the pill', 'two colours changed', 'themes.ts'],
  ['Attachment viewer zoom', 'pinch zoom jumps', 'anchor fixed on the pointer', 'image-zoom.ts'],
  ['Members pairing', 'pair a device for Ana', 'code sent', 'members-http.ts'],
] as const;
const sessions: SessionRow[] = jobs.map(([title, intent, progress, entities], index) => ({
  id: randomUUID(),
  botId: 'spike',
  kind: 'worker',
  title,
  intent,
  progress,
  entities: entities.split(' '),
  openQuestion: index === 1 ? 'Reposition or close on scroll?' : null,
  state: index === 0 ? 'running' : index === 1 ? 'waiting' : 'idle',
  done: index === 2,
  createdAt: now.toISOString(),
  lastActivityAt: new Date(now.getTime() - index * 90_000).toISOString(),
  closedAt: null,
  digest: null,
  notes: 0,
  lastOwner: intent,
}));
const messages = [
  'use pnpm, not npm',
  'close on scroll',
  'make it shorter',
  'what are you working on?',
  'can you also write the release notes for 0.39',
  'the pill is still unreadable in Dracula',
  'and the nightly job?',
  'Ana says the code expired',
  'rename Done to Shipped too',
  'is the lockfile committed?',
  'add a chart of the weekly usage',
  'pinch still jumps on the phone',
];

const root = mkdtempSync(path.join(tmpdir(), 'fauve-router-spike-'));
const warm = new WarmAgents({ max: 1, idleMs: 60_000, routerMax: 1 });
const provider = new AcpModelProvider({
  command,
  args: [...entry.args],
  root,
  ...(entry.env === undefined ? {} : { env: entry.env }),
  ...(entry.sessionMode === undefined ? {} : { sessionMode: entry.sessionMode }),
  ...(entry.sessionMeta === undefined ? {} : { sessionMeta: entry.sessionMeta }),
  warm,
  log: () => undefined,
});
const warmKey = routerWarmKey('spike');
const route = randomUUID();
const saved: { id: string | null; hash: string | null } = { id: null, hash: null };
const times: number[] = [];
let coldMs = 0;
let trusted = 0;

try {
  for (let index = 0; index <= turns; index += 1) {
    const message = messages[index % messages.length] ?? 'hello';
    const prompt = routerPrompt({ sessions, routes: [], archive: [], recent: [], message, now });
    const started = performance.now();
    let reply = '';
    for await (const chunk of provider.complete({
      botName: 'Forge',
      botDescription: 'builds and fixes the Fauve code',
      messages: [{ role: 'user', content: prompt.text }],
      instructions: routerInstructions({ name: 'Forge', description: 'builds and fixes the code' }),
      botId: 'spike',
      warmKey,
      route,
      ...(model === null ? {} : { model }),
      agentSession: {
        id: saved.id,
        instructionsHash: saved.hash,
        missed: [],
        save: (id, state) => {
          saved.id = id;
          saved.hash = state?.instructionsHash ?? null;
        },
        clear: () => {
          saved.id = null;
        },
      },
    })) {
      if (typeof chunk === 'string') {
        reply += chunk;
      } else if (chunk.kind === 'permission') {
        chunk.answer('reject');
      }
    }
    const ms = Math.round(performance.now() - started);
    const answer = parseRouteLine(reply, prompt.open, prompt.archived);
    if (index === 0) {
      coldMs = ms;
    } else {
      times.push(ms);
      trusted += answer === null ? 0 : 1;
    }
    process.stdout.write(
      `${index === 0 ? 'cold' : `warm ${index}`}\t${ms} ms\t${answer?.kind ?? 'no route'}\t${message}\n`,
    );
  }
} finally {
  warm.clear();
  rmSync(root, { recursive: true, force: true });
}

const sorted = [...times].sort((a, b) => a - b);
const at = (share: number): number =>
  sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)] ?? 0;
const median = at(0.5);
const p95 = at(0.95);
const pass = median <= medianGateMs && p95 <= p95GateMs;
process.stdout.write(
  `\nagent=${agentId} model=${model ?? 'default'} cold=${coldMs} ms median=${median} ms p95=${p95} ms trusted=${trusted}/${times.length}\n` +
    `${pass ? 'PASS' : 'FAIL'}: the gate is a median of ${medianGateMs} ms and a 95th percentile of ${p95GateMs} ms\n`,
);
process.exit(pass ? 0 : 1);
