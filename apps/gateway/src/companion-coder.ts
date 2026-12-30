import { isDeepStrictEqual } from 'node:util';
import { coderEdit, type BoardSummary, type CoderSnapshot } from '@fauve/shared';
import { validProjectFolder } from './coder-worktrees.js';
import type { Proposal } from './companion-settings.js';
import type { GatewayHttpOptions } from './server.js';

type Args = Record<string, unknown>;
type Page = (rows: readonly unknown[]) => object;
const stale = 'Projects, machine or board changed. Read coder again. No change made.';
const guide = {
  save: '{save:{id,project,machineId,directory,agent,model?,effort?,bestFor?}} creates a NEW shortcut. Use lowercase letters, digits, _ or - for id. Use an exact online machine id, an installed agent id and the absolute folder on THAT machine. Ask for the path if unknown. Never guess, clone or control the screen.',
  update:
    '{update:{id,...changed fields}} edits one saved destination. Omit unchanged fields. Null clears model, effort or bestFor. Use a new shortcut for a second machine.',
  remove:
    '{remove:"id"} removes a saved shortcut only, never files. Managed destinations are read-only.',
  board:
    'Only for a requested permanent default, add boardId alongside save or use {boardId,target:"existing id"}. Keeps board model, effort and Harness. Query {view:"boards"} for IDs. Never also send ADMIN for the same change.',
  session:
    'For a single task use /code [id] in its request or card. Keep the board unchanged. Different machines can work in parallel. Never substitute the gateway.',
  harness: 'One of {useHarness:boolean} or {autoUpdateHarness:boolean}.',
};
// Paired says nothing about the worker: old standalone clients have none, and
// their discovery switch does nothing. A worker seen earlier is a different case.
const unregisteredHelp =
  'Paired owner computers with no live Coder worker. lastSeenAt is their last recorded contact, not proof they are online. If workerSeenAt is set, the worker ran since the gateway started: the computer is probably asleep, closed or reconnecting, so wake it or open Fauve instead of advising an update. Otherwise refresh once after 20 seconds, as the gateway may have just restarted. Then check on that computer: 1. The app. Standalone Fauve Client before 0.237.0 has no worker, so toggling discovery cannot help: update it. The full Fauve desktop app already had one. 2. Coder discovery is on in Projects and machines. 3. The server address is not localhost or 127.0.0.1, even through a tunnel: discovery does not start there. Use the gateway network address. 4. Node.js 22 or later for Fauve Client.';

function boardState({ id, name, updatedAt, coderDefaults }: BoardSummary) {
  return { id, name, updatedAt, coderDefaults };
}

export function coderSettings(
  options: GatewayHttpOptions,
  self: string,
  now: () => Date,
  allowed: () => boolean,
) {
  const { codeSessions: sessions, store, agents, models } = options;
  let seen: CoderSnapshot | undefined;
  const boards = new Map<string, ReturnType<typeof boardState>>();
  function read(query: Args, page: Page) {
    if (!sessions) return { unavailable: 'Coder is unavailable on this gateway.' };
    const { view, machineId, agent, refresh } = query;
    if (
      Object.keys(query).some(
        (k) => !['offset', 'limit', 'view', 'machineId', 'agent', 'refresh'].includes(k),
      ) ||
      (refresh !== undefined && typeof refresh !== 'boolean')
    )
      return null;
    if (view === 'boards' && machineId === undefined && agent === undefined) {
      const rows = store.listBoards().map(boardState);
      boards.clear();
      for (const row of rows) boards.set(row.id, row);
      return page(
        rows.map(({ id, name, coderDefaults }) => ({
          id,
          name,
          defaults: coderDefaults && { ...coderDefaults, binding: undefined },
        })),
      );
    }
    const state = sessions.snapshot(self, agents, models, refresh === true);
    if (view !== undefined) {
      const machine = state.machines.find((m) => m.id === machineId);
      if (!machine) return null;
      if (view === 'agents' && agent === undefined)
        return page(
          machine.agents.map(({ id, label, state, models }) => ({
            id,
            label,
            state,
            models: models.length,
          })),
        );
      const selected = machine.agents.find((a) => a.id === agent);
      if (view === 'models' && selected) return { state: selected.state, ...page(selected.models) };
      return null;
    }
    if (machineId !== undefined || agent !== undefined) return null;
    seen = state;
    const unregistered = store
      .listDevices()
      .filter((d) => sessions.clients.eligible(d.id) && !sessions.clients.online(d.id))
      .sort((a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''))
      .map(({ id, name, platform, lastSeenAt }) => ({
        name,
        platform,
        lastSeenAt,
        workerSeenAt: sessions.clients.workerSeenAt(id),
      }));
    return {
      self: state.self,
      harness: state.useHarness,
      autoUpdate: state.harnessUpdate?.auto,
      change: guide,
      query:
        'Use {view:"agents",machineId}, {view:"models",machineId,agent}, {view:"boards"} or {refresh:true}. Computers and screen permissions do not register Coder machines. A machine lists an agent only with its ACP command installed: Claude Code needs claude-agent-acp and Codex needs codex-acp. Their CLIs alone are not enough.',
      ...(unregistered.length ? { unregistered: page(unregistered), unregisteredHelp } : {}),
      machines: page(
        state.machines.map(({ agents, ...m }) => ({
          ...m,
          agents: agents.slice(0, 8).map((a) => a.id),
          agentCount: agents.length,
        })),
      ),
      targets: page(state.targets.map(({ directory: _path, binding: _binding, ...t }) => t)),
    };
  }

  function propose(change: Args): Proposal | string {
    if (!sessions || !seen) return 'Read coder without a view first.';
    const state = seen;
    const { boardId, ...operation } = change;
    const keys = Object.keys(operation);
    if (
      keys.length !== 1 ||
      !['save', 'update', 'remove', 'target', 'useHarness', 'autoUpdateHarness'].includes(keys[0]!)
    )
      return 'Choose one change from the coder guide.';
    const board = typeof boardId === 'string' ? boards.get(boardId) : undefined;
    if (boardId !== undefined && (!board || !['save', 'target'].includes(keys[0]!)))
      return 'Read coder with query.view boards and use an exact boardId alongside save or target.';
    if ('target' in operation && !board) return 'A permanent target requires a boardId.';
    let request = operation;
    let previous: CoderSnapshot['targets'][number] | undefined;
    if ('update' in operation) {
      const patch = coderEdit
        .partial()
        .extend({
          id: coderEdit.shape.id,
          model: coderEdit.shape.model.nullable(),
          effort: coderEdit.shape.effort.nullable(),
          bestFor: coderEdit.shape.bestFor.nullable(),
        })
        .safeParse(operation.update);
      if (!patch.success || Object.keys(patch.data).length < 2)
        return 'Check the destination id and fields.';
      previous = state.targets.find((t) => t.id === patch.data.id);
      if (!previous || previous.managed) return 'Choose an existing editable destination.';
      if (
        patch.data.machineId &&
        patch.data.machineId !== previous.machineId &&
        !patch.data.directory
      )
        return 'Specify the folder on the new machine.';
      const { id, project, machineId, directory, agent, model, effort, bestFor } = previous;
      const merged = {
        ...{ id, project, machineId, directory, agent, model, effort, bestFor },
        ...patch.data,
      };
      request = { save: Object.fromEntries(Object.entries(merged).filter(([, v]) => v != null)) };
    } else if ('save' in operation) {
      const parsed = coderEdit.safeParse(operation.save);
      if (!parsed.success)
        return 'Check save fields against the coder guide. No commands or adapters are accepted.';
      if (state.targets.some((t) => t.id === parsed.data.id))
        return 'Shortcut already exists. Use update or a new id.';
      request = { save: parsed.data };
    } else if ('remove' in operation || 'target' in operation) {
      previous = state.targets.find((t) => t.id === (operation.remove ?? operation.target));
      if (!previous) return 'Unknown destination.';
    }
    const input = { revision: state.revision, ...request };
    const select = 'target' in operation;
    const prepare = () => {
      const current = sessions.snapshot(self, agents, models);
      if (current.revision !== state.revision || !sessions.settingsCurrent()) return stale;
      const plan = select ? undefined : sessions.planChange(input, agents);
      if (typeof plan === 'string') return plan;
      const target = plan?.target;
      const destination = target
        ? {
            id: target.id,
            machineId:
              target.deviceId ?? (target.location === 'gateway' ? 'gateway' : target.agent),
            directory: target.directory,
            agent: target.agent,
            model: target.model,
            effort: target.effort,
            binding: plan?.binding,
          }
        : select
          ? current.targets.find((t) => t.id === previous?.id)
          : undefined;
      if (
        previous &&
        !select &&
        previous.binding !== destination?.binding &&
        store.listBoards().some((b) => b.coderDefaults?.target === previous.id)
      )
        return 'A board uses this destination. Create a second shortcut or move the board first.';
      const machine = current.machines.find((m) => m.id === destination?.machineId);
      if (
        destination &&
        (!machine?.online || machine.name !== state.machines.find((m) => m.id === machine.id)?.name)
      )
        return stale;
      if (machine?.location === 'client' && !machine.folderChecks)
        return 'Update the paired desktop for Coder folder checks.';
      let assignment;
      if (board) {
        const latest = store.getBoard(board.id);
        if (!latest || !isDeepStrictEqual(board, boardState(latest)) || !destination?.binding)
          return stale;
        if (board.coderDefaults?.ship)
          return 'Disable shipping before moving this board. Merge permission never transfers to another destination.';
        const defaults = {
          ...board.coderDefaults,
          target: destination.id,
          binding: destination.binding,
        };
        const error = sessions.checkBoard(defaults, agents, target);
        if (error) return error;
        if (machine?.location === 'gateway' && !validProjectFolder(destination.directory, true))
          return 'Choose a Git checkout root on the gateway for board work.';
        assignment = { id: board.id, defaults };
      }
      return { plan, destination, machine, assignment };
    };
    const first = prepare();
    if (typeof first === 'string') return first;
    const { destination, machine, assignment } = first;
    const describe = (value: unknown) =>
      JSON.stringify(value, (key, v: unknown) => (key === 'binding' ? undefined : v));
    const summary = [
      'Change Coder settings?',
      ...(previous
        ? [(select ? 'Use destination ' : 'Current destination ') + describe(previous)]
        : []),
      ...('save' in request
        ? [(previous ? 'Update destination ' : 'Create destination ') + describe(request.save)]
        : select
          ? []
          : ['Requested ' + describe(request)]),
      ...(machine
        ? ['Machine ' + describe(machine.name) + ' (' + machine.location + ', ' + machine.id + ')']
        : []),
      ...(assignment && board
        ? [
            'Board ' + describe(board.name) + ' (' + board.id + ')',
            'Current defaults ' + describe(board.coderDefaults ?? null),
            'New defaults ' + describe(assignment.defaults),
          ]
        : []),
      ...(machine?.location === 'client'
        ? ['Check this folder on the paired desktop before saving.']
        : []),
      'No session will start.',
    ].join('\n');
    return {
      summary,
      async apply() {
        if (typeof prepare() === 'string') return stale;
        if (
          machine?.location === 'client' &&
          destination &&
          !(await sessions.clients.checkFolder(machine.id, destination.directory, !!assignment))
        )
          return 'Could not verify the folder on the paired desktop. No change made.';
        if (!allowed()) return stale;
        const fresh = prepare();
        if (typeof fresh === 'string') return fresh;
        if (
          !isDeepStrictEqual(fresh.assignment, assignment) ||
          !isDeepStrictEqual(fresh.destination, destination)
        )
          return stale;
        const at = now().toISOString();
        if (fresh.plan) {
          const error = fresh.plan.apply(assignment && { ...assignment, at });
          if (error) return error;
        } else if (assignment) {
          const saved = store.updateBoard(
            assignment.id,
            { coderDefaults: assignment.defaults },
            at,
          );
          if (!saved || typeof saved === 'string') return stale;
        }
        return (
          'Updated Coder settings.' +
          (destination ? ' Destination ' + destination.id + '.' : '') +
          (board ? ' Board ' + JSON.stringify(board.name) + ' updated.' : '')
        );
      },
    };
  }
  return { read, propose };
}
