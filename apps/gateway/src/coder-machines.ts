import { CodeChoiceError, matchesModel } from './coder-choices.js';
import { namesHelp } from './coder-names.js';
import { localProfiles } from './coder-profiles.js';
import { randomUUID } from 'node:crypto';
import {
  coderEvent,
  coderJob,
  coderPoll,
  type CoderInventory,
  type EffortQuery,
  type FolderQuery,
  type CoderJob,
  type CodeTarget,
} from '@fauve/shared';
import type { AgentCatalog } from './agent-catalog.js';
import {
  effortsFor,
  type ModelCatalog,
  type ModelCatalogs,
  type CatalogId,
} from './model-catalog.js';
import { agentToolKinds } from './echo-provider.js';
import type { Controls } from './coder.js';

export class LocalInventory {
  constructor(
    private root: string,
    private cloud = false,
  ) {}
  agents: CoderInventory = [];
  private readonly catalogs = new Map<string, ModelCatalog>();
  async efforts(agent: string, model: string | null): Promise<string[]> {
    const catalog = this.catalogs.get(agent);
    if (!catalog) return [];
    try {
      const list = await catalog.list();
      if (!list) return [];
      const selected = await effortsFor(catalog, list, model);
      return selected.efforts.slice(0, 64).map((level) => level.id);
    } catch {
      return [];
    }
  }
  private checked = 0;
  private running = false;
  scan(catalog: AgentCatalog | undefined, models: ModelCatalogs | undefined, refresh = false) {
    if (this.running || (!refresh && Date.now() - this.checked < 120000)) return;
    this.checked = Date.now();
    this.running = true;
    this.catalogs.clear();
    this.agents = (catalog?.list() ?? [])
      .filter((a) => a.installed)
      .map((a) => ({ id: a.id, label: a.label.slice(0, 100), models: [], state: 'checking' }));
    const profiles = localProfiles(this.root, this.cloud);
    for (const { id, label } of profiles)
      this.agents.push({ id, label, models: [], state: 'checking' });
    void Promise.all(
      this.agents.map(async (a) => {
        const selected =
          profiles.find((p) => p.id === a.id)?.catalog ?? models?.[a.id as CatalogId];
        if (selected) this.catalogs.set(a.id, selected);
        const list = await selected?.list(refresh).catch(() => null);
        a.models = (list?.models ?? []).slice(0, 512).map(({ id, label }) => ({ id, label }));
        a.state = a.models.length ? 'ready' : 'unknown';
      }),
    ).finally(() => {
      this.running = false;
    });
  }
}

type Client = {
  id: string;
  name: string;
  instance: string;
  seen: number;
  agents?: CoderInventory;
  verifiedSettings?: boolean;
  cardWorktrees?: boolean;
  cardNames?: boolean;
  folderChecks?: boolean;
  folder?: { query: FolderQuery; sent: boolean; finish(valid: boolean): void };
  probe?: { query: EffortQuery; sent: boolean; finish(levels: string[]): void };
  refresh: boolean;
};
type Pending = {
  device: string;
  job: CoderJob;
  controls: Controls;
  queued?: boolean;
  sent: boolean;
  waiting: boolean;
  finish: (
    report: string | null,
    reason?: 'settings' | 'worktree' | 'names',
    cause?: string,
  ) => void;
};
export function supports(
  agents: CoderInventory | undefined,
  t: Pick<CodeTarget, 'agent' | 'model'>,
) {
  const found = agents?.find((a) => a.id === t.agent);
  return (
    !!found &&
    (!t.model ||
      found.state !== 'ready' ||
      found.models.some((m) => matchesModel(t.model!, m.id, m.label)))
  );
}

export class ClientMachines {
  private clients = new Map<string, Client>();
  private jobs = new Map<string, Pending>();
  // Survives forget(), to tell a sleeping desktop from one that never had a worker.
  private lastPolls = new Map<string, number>();
  constructor(
    private trusted: (id: string) => boolean,
    private clock = Date.now,
  ) {}
  private forget(id: string) {
    this.clients.get(id)?.probe?.finish([]);
    this.clients.get(id)?.folder?.finish(false);
    this.clients.delete(id);
    for (const pending of this.jobs.values()) if (pending.device === id) pending.finish(null);
  }
  eligible(id: string) {
    return this.trusted(id);
  }
  workerSeenAt(id: string) {
    const at = this.lastPolls.get(id);
    return at === undefined ? undefined : new Date(at).toISOString();
  }
  online(id: string) {
    const c = this.clients.get(id);
    if (c && (this.clock() - c.seen > 18000 || !this.trusted(c.id))) {
      this.forget(id);
      return undefined;
    }
    return c;
  }
  supports(device: string, target: Pick<CodeTarget, 'agent' | 'model' | 'effort'>) {
    const c = this.online(device);
    return (
      (!!c?.verifiedSettings || (!target.model && !target.effort)) && supports(c?.agents, target)
    );
  }
  list(refresh = false) {
    const result = [];
    for (const id of this.clients.keys()) {
      const c = this.online(id);
      if (!c) continue;
      if (refresh) c.refresh = true;
      result.push({
        id,
        name: c.name,
        location: 'client' as const,
        boardReady: !!c.cardWorktrees && !!c.verifiedSettings,
        folderChecks: !!c.folderChecks,
        agents: c.agents ?? [],
        online: true,
      });
    }
    return result;
  }
  // The desktop looks up one advertised model without receiving a task or folder.
  efforts(device: string, agent: string, model: string | null): Promise<string[]> {
    const client = this.online(device);
    const offered = client?.agents?.find((a) => a.id === agent);
    if (
      !client?.verifiedSettings ||
      !client.cardWorktrees ||
      !offered ||
      (model !== null && !offered.models.some((m) => m.id === model))
    )
      return Promise.resolve([]);
    client.probe?.finish([]);
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish([]), 12000);
      function finish(levels: string[]) {
        clearTimeout(timer);
        if (client) delete client.probe;
        resolve(levels);
      }
      client.probe = { query: { id: randomUUID(), agent, model }, sent: false, finish };
    });
  }
  // Only for the exact path on an approved destination change. Never request a
  // directory listing, create a checkout or send a task to test availability.
  checkFolder(device: string, directory: string, git: boolean): Promise<boolean> {
    const client = this.online(device);
    if (!client?.folderChecks || client.folder) return Promise.resolve(false);
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish(false), 12000);
      function finish(valid: boolean) {
        clearTimeout(timer);
        if (client) delete client.folder;
        resolve(valid);
      }
      client.folder = { query: { id: randomUUID(), directory, git }, sent: false, finish };
    });
  }
  poll(device: string, value: unknown) {
    const parsed = coderPoll.safeParse(value);
    if (!parsed.success || !this.trusted(device)) return null;
    const data = parsed.data;
    let c = this.online(device);
    if (c && c.instance !== data.instance) {
      this.forget(device);
      c = undefined;
    }
    c ??= { id: device, instance: data.instance, name: data.name, seen: 0, refresh: false };
    c.seen = this.clock();
    this.lastPolls.set(device, c.seen);
    c.name = data.name;
    c.verifiedSettings = data.verifiedSettings === true;
    c.cardWorktrees = data.cardWorktrees === true;
    c.cardNames = data.cardNames === true;
    c.folderChecks = data.folderChecks === true;
    if (data.inventory) c.agents = data.inventory;
    this.clients.set(device, c);
    if (data.folderReply && c.folder?.sent && data.folderReply.id === c.folder.query.id)
      c.folder.finish(data.folderReply.valid && c.folderChecks);
    const folderQuery = c.folder && !c.folder.sent ? c.folder.query : undefined;
    if (c.folder) c.folder.sent = true;
    if (data.effortReply && c.probe?.sent && data.effortReply.id === c.probe.query.id)
      c.probe.finish(data.effortReply.levels);
    const effortQuery = c.probe && !c.probe.sent ? c.probe.query : undefined;
    if (c.probe) c.probe.sent = true;
    const refresh = c.refresh;
    c.refresh = false;
    const jobs: CoderJob[] = [];
    const active: string[] = [];
    for (const pending of this.jobs.values()) {
      if (pending.device !== device) continue;
      if (
        (pending.job.card && !c.cardWorktrees) ||
        (pending.sent && !data.active.includes(pending.job.id))
      ) {
        pending.finish(null);
        continue;
      }
      active.push(pending.job.id);
      if (!pending.sent) {
        pending.sent = true;
        jobs.push(pending.job);
      }
    }
    return {
      ...(folderQuery ? { folderQuery } : {}),
      folderChecks: true,
      ...(effortQuery ? { effortQuery } : {}),
      jobs,
      active,
      refresh,
      publish: !c.agents,
      verifiedSettings: true,
      cardWorktrees: true,
      cardNames: true,
      failureCauses: true,
    };
  }
  async event(device: string, id: string, value: unknown) {
    const parsed = coderEvent.safeParse(value);
    if (!parsed.success || !this.online(device)) return null;
    const p = this.jobs.get(id);
    if (!p?.sent || p.device !== device || p.waiting) return null;
    const event = parsed.data;
    if (event.kind === 'starting') {
      if (!p.job.card || p.queued || p.controls.signal.aborted) return null;
      p.controls.checkout?.started();
      return { ok: true };
    }
    if (event.kind === 'checkout') {
      if (!p.job.card) return null;
      if (!!p.queued !== event.queued) {
        p.queued = event.queued;
        p.controls.checkout?.waiting(event.queued);
      }
      return { ok: true };
    }
    if (event.kind === 'permission') {
      p.waiting = true;
      let approved = false;
      try {
        await p.controls.permission({
          kind: 'permission',
          toolKind:
            agentToolKinds.find((kind) => event.summary.startsWith(kind + ' · ')) ?? 'other',
          summary: event.summary,
          answer(decision) {
            approved = decision === 'allow_once';
          },
        });
      } finally {
        p.waiting = false;
      }
      return { approved: approved && this.jobs.has(id) && !!this.online(device) };
    }
    if (event.kind === 'done' && event.usage)
      p.controls.usage?.(
        p.job.agent,
        event.selectedModel ?? p.job.model ?? null,
        event.usage,
        p.job.effort ?? null,
      );
    p.finish(
      event.kind === 'done' ? event.text : null,
      event.kind === 'failed' ? event.reason : undefined,
      event.kind === 'failed' ? event.cause : undefined,
    );
    return { ok: true };
  }
  run(
    t: CodeTarget,
    prompt: string,
    instructions: string,
    controls: Controls,
  ): Promise<string | null> {
    const device = t.deviceId;
    if (!device || !this.supports(device, t) || controls.signal.aborted)
      return Promise.resolve(null);
    const card = controls.checkout?.card;
    const client = this.online(device);
    if (card && !client?.cardWorktrees) return Promise.resolve(null);
    const job = coderJob.parse({
      id: randomUUID(),
      // An older desktop refuses a job with a title, so its cards keep the default names.
      ...(card
        ? { card: client?.cardNames ? card : { id: card.id, existing: card.existing } }
        : {}),
      project: t.project,
      directory: t.directory,
      agent: t.agent,
      model: t.model,
      effort: t.effort,
      prompt,
      instructions,
    });
    return new Promise((resolve, reject) => {
      const started = this.clock();
      const timer = setInterval(() => {
        if (this.clock() - started > 24 * 60 * 60 * 1000) finish(null);
        else this.online(device);
      }, 3000);
      timer.unref();
      const abort = () => finish(null);
      const finish: Pending['finish'] = (text, reason, cause) => {
        clearInterval(timer);
        if (this.jobs.get(job.id)?.queued) controls.checkout?.waiting(false);
        this.jobs.delete(job.id);
        controls.signal.removeEventListener('abort', abort);
        if (reason === 'worktree')
          reject(
            new CodeChoiceError(
              'Check Git, the worktree and the card branch on the paired desktop.',
            ),
          );
        else if (reason === 'names')
          reject(new CodeChoiceError('On the paired desktop: ' + namesHelp));
        else if (reason === 'settings')
          reject(
            new CodeChoiceError(
              'The paired ACP could not confirm the requested model or effort. Check its catalogue.',
            ),
          );
        else if (cause) reject(new Error('The paired session failed', { cause }));
        else resolve(text);
      };
      controls.signal.addEventListener('abort', abort, { once: true });
      this.jobs.set(job.id, { device, job, controls, sent: false, waiting: false, finish });
    });
  }
}
