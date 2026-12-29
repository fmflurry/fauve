import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { isPullRequestRepo } from '@fauve/shared';
import type { BoardStore } from './board-store.js';
import { githubRepoOf } from './cloud-sessions.js';
import { CodeChoiceError } from './coder-choices.js';

export class WorktreeError extends CodeChoiceError {}

type Grant = () => void;
type Waiter = (release: Grant) => void;

// Hand the reservation directly to the oldest live waiter. A new launch
// cannot jump the queue between releasing a checkout and waking the next run.
export class CheckoutQueue {
  private readonly held = new Map<string, Set<Waiter>>();

  busy(key: string) {
    return this.held.has(key);
  }

  acquire(key: string, signal: AbortSignal, wait?: (queued: boolean) => void) {
    if (signal.aborted) return null;
    const queue = this.held.get(key);
    if (!queue) {
      const waiting = new Set<Waiter>();
      this.held.set(key, waiting);
      const release = () => {
        const next = waiting.values().next().value;
        if (next) next(release);
        else this.held.delete(key);
      };
      return release;
    }
    if (!wait) return null;
    wait(true);
    return new Promise<Grant | null>((resolve) => {
      const cancel = () => {
        queue.delete(grant);
        resolve(null);
      };
      const grant: Waiter = (release) => {
        queue.delete(grant);
        signal.removeEventListener('abort', cancel);
        resolve(release);
      };
      queue.add(grant);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
    }).then((release) => {
      try {
        wait(false);
        return release;
      } catch (error) {
        release?.();
        throw error;
      }
    });
  }
}

export type CardCheckout = {
  id: string;
  existing?: string;
};

// Only the original card can designate a pre-existing, linked worktree.
// Neither worker output nor a coordinator's generated brief supplies a path.
export function cardCheckout(id: string, source: string): CardCheckout {
  const match = /\bworktree[ \t]*:?[ \t]+(?:`(~?\/[^`\r\n]+)`|(~?\/\S+?)[.,;]?(?=\s|$))/i.exec(
    source,
  );
  return { id, existing: match?.[1] ?? match?.[2] };
}

const execute = promisify(execFile);
const git = (cwd: string, ...args: string[]) => gitWithin(120_000, cwd, ...args);
async function gitWithin(timeout: number, cwd: string, ...args: string[]) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name];
  env.GIT_TERMINAL_PROMPT = '0';
  try {
    const { stdout } = await execute('git', args, { cwd, env, timeout });
    return stdout.replace(/\r?\n$/, '');
  } catch {
    throw new WorktreeError(
      'Git could not prepare the card worktree. Check Git, the project HEAD, branch and directory permissions.',
    );
  }
}

export function validProjectFolder(folder: string, git = false) {
  try {
    if (realpathSync(folder) !== folder || !statSync(folder).isDirectory()) return false;
    if (!git) return true;
    const marker = lstatSync(path.join(folder, '.git'));
    return marker.isFile() || marker.isDirectory();
  } catch {
    return false;
  }
}

function check(condition: unknown): asserts condition {
  if (!condition)
    throw new WorktreeError(
      'Check the card worktree, its Git registration and branch. No shared checkout was used.',
    );
}

export type Worktree = {
  root: string;
  directory: string;
  branch: string;
  managed: boolean;
};

function automated(root: string, id: string): Worktree {
  const key = createHash('sha256').update(id).digest('hex').slice(0, 24);
  return {
    root,
    directory: path.join(root + '-wt', 'fauve-' + key),
    branch: 'fauve/card-' + key,
    managed: true,
  };
}

async function registered(root: string, directory: string) {
  const listing = await git(root, 'worktree', 'list', '--porcelain', '-z');
  // The first entry is the main checkout, never an eligible linked worktree.
  const record = listing
    .split('\0\0')
    .slice(1)
    .find((entry) => entry.startsWith('worktree ' + directory + '\0'));
  if (!record) return null;
  const branch = record.split('\0').find((field) => field.startsWith('branch refs/heads/'));
  check(
    branch && validProjectFolder(directory) && lstatSync(path.join(directory, '.git')).isFile(),
  );
  check((await git(directory, 'rev-parse', '--show-toplevel')) === directory);
  const common = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
  check((await git(root, ...common)) === (await git(directory, ...common)));
  return branch.slice('branch refs/heads/'.length);
}

export async function planWorktree(root: string, card: CardCheckout, saved?: Worktree) {
  check(validProjectFolder(root));
  const metadata = lstatSync(path.join(root, '.git'), { throwIfNoEntry: false });
  if (!metadata) {
    check(!saved && !card.existing);
    return null;
  }
  check(metadata.isFile() || metadata.isDirectory());
  const plan = automated(root, card.id);
  if (saved) {
    check(
      saved.root === root &&
        (!saved.managed || (plan.directory === saved.directory && plan.branch === saved.branch)),
    );
    return saved;
  }
  if (!card.existing || lstatSync(plan.directory, { throwIfNoEntry: false })) return plan;
  const directory = card.existing.startsWith('~/')
    ? path.join(homedir(), card.existing.slice(2))
    : card.existing;
  check(
    path.isAbsolute(directory) &&
      directory !== root &&
      !path.basename(directory).startsWith('fauve-'),
  );
  const branch = await registered(root, directory);
  check(branch && !branch.startsWith('fauve/card-'));
  return { root, directory, branch, managed: false };
}

// The read-only plan goes in the permission prompt. Revalidate it under
// the reservation after approval, before writing anything or starting ACP.
export async function prepareWorktree(tree: Worktree) {
  const { root, directory, branch, managed } = tree;
  check(validProjectFolder(root) && (await git(root, 'rev-parse', '--show-toplevel')) === root);
  const parent = path.dirname(directory);
  if (lstatSync(parent, { throwIfNoEntry: false })) check(validProjectFolder(parent));
  const current = await registered(root, directory);
  if (current === null) {
    check(managed && !lstatSync(directory, { throwIfNoEntry: false }));
    const found = await git(root, 'branch', '--list', '--format=%(refname)', branch);
    await git(
      root,
      'worktree',
      'add',
      ...(found ? [directory, branch] : ['-b', branch, directory, 'HEAD']),
    );
    check((await registered(root, directory)) === branch);
  } else check(current === branch);
}

export function gitRepoOf(folder: string): Promise<string | null> {
  return gitWithin(3_000, folder, 'remote', 'get-url', 'origin').then(githubRepoOf, () => null);
}

export async function checkoutRepoOf(folder: string): Promise<string | null> {
  const repo = (await gitRepoOf(folder))?.toLowerCase() ?? '';
  return isPullRequestRepo(repo) ? repo : null;
}

// An earlier gateway saved the checkouts of a card without their repository.
export async function learnCheckoutRepos(
  store: Pick<BoardStore, 'checkoutsWithoutRepo' | 'saveCheckoutRepo'>,
  repoOf = checkoutRepoOf,
): Promise<void> {
  for (const root of store.checkoutsWithoutRepo()) {
    const repo = await repoOf(root);
    if (repo) store.saveCheckoutRepo(root, repo);
  }
}

export function worktreeInstructions(instructions: string, tree: Worktree | null) {
  return tree
    ? 'Work only in the assigned card worktree. Reuse its changes. Do not switch branches or create another worktree.\n' +
        instructions
    : instructions;
}

export async function removeMergedWorktree(tree: Worktree, cardId: string) {
  const { root, directory, branch } = tree;
  const expected = automated(root, cardId);
  if (!tree.managed || expected.directory !== directory || expected.branch !== branch) return;
  if (!validProjectFolder(root) || (await registered(root, directory)) !== branch) return;
  if (await git(directory, 'status', '--porcelain', '--ignored', '--untracked-files=all')) return;
  await git(root, 'merge-base', '--is-ancestor', 'refs/heads/' + branch, 'HEAD');
  await git(root, 'worktree', 'remove', directory);
}
