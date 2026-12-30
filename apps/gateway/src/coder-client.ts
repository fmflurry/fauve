import {
  WorktreeError,
  WorktreeNamesError,
  CheckoutQueue,
  planWorktree,
  prepareWorktree,
  worktreeInstructions,
  validProjectFolder,
} from './coder-worktrees.js';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { coderDispatch, type CoderJob } from '@fauve/shared';
import { agentCatalog, knownAgents, privateConfigEnv } from './agent-catalog.js';
import { profileWorker } from './coder-profiles.js';
import { acpRoot, acpArgs } from './select-provider.js';
import { agentSearchPath, resolveOnPath } from './path-lookup.js';
import { agentModelCatalogs, modelCatalog } from './model-catalog.js';
import { CodeChoiceError, failureCause } from './coder-choices.js';
import { LocalInventory, supports } from './coder-machines.js';
import { macComputerName } from './host-command.js';
import { machineName } from './coder.js';
import type { TurnUsage } from './echo-provider.js';

const instance = randomUUID();
const running = new Map<string, AbortController>();
const consent = new Map<string, (ok: boolean) => void>();
const input = createInterface({ input: process.stdin });
let stopping = false;
const stop = () => {
  stopping = true;
  for (const controller of running.values()) controller.abort();
  setTimeout(() => process.exit(0), 1000);
};
input.on('close', stop);
input.on('line', (line) => {
  if (line === 'stop') {
    stop();
    return;
  }
  const value = JSON.parse(line);
  if (value.id) consent.get(value.id)?.(value.accepted === true);
  else if (value.url && value.token) void connect(value.url, value.token);
});

async function connect(url: string, token: string) {
  const base = new URL(url);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) return;
  const post = async (path: string, body: unknown, signal: AbortSignal) => {
    const response = await fetch(base.href.replace(/\/+$/, '') + '/v1/coder/' + path, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error('Gateway refused Coder');
    return (await response.json()) as { approved?: boolean };
  };
  const name = machineName(
    process.platform === 'darwin' ? await macComputerName().catch(() => null) : null,
  );
  const root = acpRoot(process.env);
  const resolve = (command: string) => resolveOnPath(command, agentSearchPath(process.env));
  const models = agentModelCatalogs(knownAgents, resolve, root, privateConfigEnv);
  const custom = process.env.FAUVE_ACP_COMMAND?.trim();
  const catalogs = custom
    ? {
        ...models,
        custom: modelCatalog({
          root,
          command: () => resolve(custom),
          args: acpArgs(process.env.FAUVE_ACP_ARGS),
        }),
      }
    : models;
  const inventory = new LocalInventory(root);
  let agents: ReturnType<typeof agentCatalog> | undefined;
  const folders = new CheckoutQueue();
  async function run(job: CoderJob, signal: AbortSignal, verified: boolean) {
    const send = (event: unknown) => post('jobs/' + job.id, event, signal);
    let release: (() => void) | null = null;
    try {
      if (!supports(inventory.agents, job) || !validProjectFolder(job.directory)) throw Error();
      const tree = job.card ? await planWorktree(job.directory, job.card) : null;
      const directory = tree?.directory ?? job.directory;
      let updates = Promise.resolve(true);
      const waiting = (queued: boolean) => {
        updates = updates.then(
          async (ok) =>
            ok &&
            (await send({ kind: 'checkout', queued }).then(
              () => true,
              () => false,
            )),
        );
      };
      release = await folders.acquire(directory, signal, job.card ? waiting : undefined);
      if (!(await updates) || !release || signal.aborted) throw Error();
      const accepted = await new Promise<boolean>((resolve) => {
        const finish = (ok: boolean) => {
          clearTimeout(timer);
          consent.delete(job.id);
          resolve(ok);
        };
        const timer = setTimeout(() => finish(false), 120000);
        consent.set(job.id, finish);
        signal.addEventListener('abort', () => finish(false), { once: true });
        const { id, project, agent, model, effort } = job;
        process.stdout.write(
          JSON.stringify({ id, project, agent, model, effort, directory }) + '\n',
        );
      });
      if (!accepted || signal.aborted || !validProjectFolder(job.directory)) throw Error();
      const found = agents?.resolve(job.agent);
      const worker = job.agent.startsWith('local-')
        ? profileWorker(root, job.agent)
        : found?.kind === 'ready'
          ? found.provider
          : undefined;
      if (worker?.id !== 'acp') throw Error();
      if (tree && job.card) await prepareWorktree(tree, job.card.id);
      if (job.card) await send({ kind: 'starting' });
      if (signal.aborted) throw Error();
      let text = '';
      let usage: TurnUsage | undefined;
      let selectedModel: string | undefined;
      for await (const part of worker.complete({
        botName: 'Coder',
        botId: job.id,
        signal,
        autonomous: false,
        codeDirectory: directory,
        instructions: worktreeInstructions(job.instructions, tree),
        model: job.model,
        effort: job.effort,
        selectedModel: (model) => {
          selectedModel = model;
        },
        messages: [{ role: 'user', content: job.prompt }],
        usage: (value) => {
          usage = value;
        },
      })) {
        if (typeof part === 'string') text = (text + part).slice(-16000);
        else if (part.kind === 'permission') {
          const response = await send({
            kind: 'permission',
            summary: (part.toolKind + ' · ' + part.summary).slice(0, 32000),
          }).catch(() => null);
          part.answer(response?.approved === true && !signal.aborted ? 'allow_once' : 'reject');
        }
      }
      await send({
        kind: 'done',
        text,
        usage,
        selectedModel: verified ? selectedModel : undefined,
      });
    } catch (error) {
      await send({
        kind: 'failed',
        reason:
          job.card && error instanceof WorktreeError
            ? error instanceof WorktreeNamesError
              ? 'names'
              : 'worktree'
            : verified && error instanceof CodeChoiceError
              ? 'settings'
              : undefined,
        // The gateway masks its secrets in it. An empty one is a refusal, not a failure.
        ...(failureCauses ? { cause: failureCause(error).slice(0, 8000) } : {}),
      }).catch(() => undefined);
    } finally {
      release?.();
      running.delete(job.id);
    }
  }
  let published = '';
  let refresh = false;
  // Old gateways reject unknown fields. Send new ones only after negotiation.
  let verified = false;
  let cardWorktrees = false;
  let cardNames = false;
  let failureCauses = false;
  let folderChecks = false;
  let folderReply: { id: string; valid: boolean } | undefined;
  let latestQuery: string | undefined;
  let effortReply: { id: string; levels: string[] } | undefined;
  while (!stopping) {
    let wait = 3000;
    try {
      if (agents) inventory.scan(agents, catalogs, refresh);
      const current = JSON.stringify(inventory.agents);
      const reply = effortReply;
      const answer = coderDispatch.parse(
        await post(
          'poll',
          {
            name,
            instance,
            ...(folderChecks ? { folderChecks: true, folderReply } : {}),
            ...(reply ? { effortReply: reply } : {}),
            ...(verified ? { verifiedSettings: true } : {}),
            ...(cardWorktrees ? { cardWorktrees: true } : {}),
            ...(cardNames ? { cardNames: true } : {}),
            active: [...running.keys()],
            ...(agents && current !== published ? { inventory: inventory.agents } : {}),
          },
          AbortSignal.timeout(9000),
        ),
      );
      if (stopping) return;
      folderChecks = answer.folderChecks === true;
      folderReply = undefined;
      if (folderChecks && answer.folderQuery) {
        const { id, directory, git } = answer.folderQuery;
        folderReply = { id, valid: validProjectFolder(directory, git) };
        wait = 120;
      }
      if (effortReply === reply) effortReply = undefined;
      if (answer.effortQuery) {
        const { id, agent, model } = answer.effortQuery;
        latestQuery = id;
        wait = 400;
        // Never block heartbeats or accept a model outside this desktop's inventory.
        void inventory.efforts(agent, model).then((levels) => {
          if (latestQuery === id) effortReply = { id, levels };
        });
      }
      agents ??= agentCatalog(process.env, root);
      published = answer.publish ? '' : current;
      refresh = answer.refresh;
      verified = answer.verifiedSettings === true;
      cardWorktrees = answer.cardWorktrees === true;
      cardNames = answer.cardNames === true;
      failureCauses = answer.failureCauses === true;
      if (refresh || answer.publish) wait = 120;
      for (const [id, controller] of running) if (!answer.active.includes(id)) controller.abort();
      for (const job of answer.jobs) {
        if (!answer.active.includes(job.id) || running.has(job.id)) continue;
        const controller = new AbortController();
        running.set(job.id, controller);
        void run(job, controller.signal, verified);
      }
    } catch {
      for (const controller of running.values()) controller.abort();
      latestQuery = undefined;
      effortReply = undefined;
      verified = false;
      folderChecks = false;
      folderReply = undefined;
      cardWorktrees = false;
      cardNames = false;
      failureCauses = false;
      wait = 8000;
    }
    await delay(wait);
  }
}
