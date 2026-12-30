import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { isPullRequestRepo, workItemId, type BoardCard } from '@fauve/shared';
import type { BoardStore } from './board-store.js';
import { githubRepoOf } from './cloud-sessions.js';
import { CodeChoiceError } from './coder-choices.js';
import {
  branchChoices,
  folderOf,
  freeBranch,
  namesFile,
  namesHelp,
  parseConvention,
  validBranch,
} from './coder-names.js';

export class WorktreeError extends CodeChoiceError {}
export class WorktreeNamesError extends WorktreeError {}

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
  title?: string;
  workItem?: string;
};

// Only the original card can designate a pre-existing, linked worktree.
// Neither worker output nor a coordinator's generated brief supplies a path.
export function cardCheckout(
  card: Pick<BoardCard, 'id' | 'title' | 'description' | 'workItemUrl'>,
): CardCheckout {
  const match = /\bworktree[ \t]*:?[ \t]+(?:`(~?\/[^`\r\n]+)`|(~?\/\S+?)[.,;]?(?=\s|$))/i.exec(
    [card.title, card.description].join('\n'),
  );
  const workItem = workItemId(card.workItemUrl ?? '');
  return {
    id: card.id,
    existing: match?.[1] ?? match?.[2],
    title: card.title,
    workItem: workItem && workItem.length <= 10 ? workItem : undefined,
  };
}

const execute = promisify(execFile);
const git = (cwd: string, ...args: string[]) => gitWithin(120_000, cwd, ...args);
async function gitWithin(timeout: number, cwd: string, ...args: string[]) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name];
  env.GIT_TERMINAL_PROMPT = '0';
  try {
    const { stdout } = await execute('git', args, { cwd, env, timeout, maxBuffer: 2 ** 26 });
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

const keyOf = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 24);

function automated(root: string, id: string): Worktree {
  const key = keyOf(id);
  return {
    root,
    directory: path.join(root + '-wt', 'fauve-' + key),
    branch: 'fauve/card-' + key,
    managed: true,
  };
}

// The folder follows from the branch, so whoever knows the branch of a card knows its folder.
function treeOf(root: string, id: string, branch: string): Worktree {
  const plan = automated(root, id);
  if (branch === plan.branch) return plan;
  check(validBranch(branch));
  return { root, directory: path.join(root + '-wt', folderOf(branch)), branch, managed: true };
}

// A paired desktop has no database, so the repository itself remembers the card of a named branch.
// Git drops the entry with the branch. The value repeats the name because a renamed or copied
// branch keeps the entry, and that branch is the owner's.
async function cardBranches(root: string) {
  const config = await git(root, 'config', '--local', '--list', '-z');
  const cards = new Map<string, string>();
  for (const entry of config.split('\0')) {
    const match = /^branch\.(.+)\.fauvecard\n([a-f0-9]{24}) (.+)$/.exec(entry);
    if (match && match[1] === match[3]) cards.set(match[1]!, match[2]!);
  }
  return cards;
}

async function ownsBranch(root: string, id: string, branch: string) {
  return (
    branch === automated(root, id).branch || (await cardBranches(root)).get(branch) === keyOf(id)
  );
}

async function claimBranch(root: string, id: string, branch: string) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await git(root, 'config', '--local', `branch.${branch}.fauveCard`, keyOf(id) + ' ' + branch);
      return;
    } catch (error) {
      // Git fails at once, without waiting, while another process writes this file.
      if (attempt === 5) throw error;
      await delay(100 * attempt);
    }
  }
}

// The committed file, so an edit in progress or a link to another file never counts.
async function readConvention(root: string) {
  const entry = await git(root, 'ls-tree', '-l', 'HEAD', '--', namesFile);
  if (!entry) return null;
  const file = /^100(?:644|755) blob ([a-f0-9]+) +(\d+)\t/.exec(entry);
  return file && Number(file[2]) <= 4096 ? git(root, 'cat-file', 'blob', file[1]!) : '';
}

// Names wait for an approval before Git knows them. A refused card keeps its name until the process
// restarts.
const planned = new Map<string, string>();

async function namedTree(
  root: string,
  card: CardCheckout,
  title: string,
  saved: readonly string[],
) {
  const file = await readConvention(root);
  if (file === null) return null;
  const refs = await git(root, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes');
  // A remote branch counts under both of its names: Git would read a local upstream/main first.
  const branches = refs
    .split(/\r?\n/)
    .flatMap((ref) => [
      ref.replace(/^refs\/(?:heads|remotes\/[^/]+)\//, ''),
      ref.replace(/^refs\/(?:heads|remotes)\//, ''),
    ]);
  if (branches.includes(automated(root, card.id).branch)) return null;
  const convention = parseConvention(file);
  if (!convention) throw new WorktreeNamesError(namesHelp);
  // Git still knows a worktree whose folder was deleted by hand, and refuses its path.
  const known = (await worktrees(root)).map((entry) => entry.directory.toLowerCase());
  const key = keyOf(card.id);
  const owner = key + root;
  const choices = branchChoices(convention, { title, workItem: card.workItem }, key);
  const branch = freeBranch(choices, [...branches, ...saved], (choice) => {
    const { directory } = treeOf(root, card.id, choice);
    return (
      !!lstatSync(directory, { throwIfNoEntry: false }) ||
      known.includes(directory.toLowerCase()) ||
      [...planned].some(
        ([other, taken]) => other !== owner && taken.toLowerCase() === directory.toLowerCase(),
      )
    );
  });
  if (!branch)
    throw new WorktreeError(
      'No branch name is free for this card. Rename the card, or a branch such as "feat" that blocks "feat/...". Another card can also hold that name.',
    );
  const tree = treeOf(root, card.id, branch);
  planned.set(owner, tree.directory);
  return tree;
}

// Git for Windows prints C:/shop for C:\shop.
const nativePath = (folder: string) => path.normalize(folder);

async function worktrees(root: string) {
  const listing = await git(root, 'worktree', 'list', '--porcelain', '-z');
  // The first entry is the main checkout, never an eligible linked worktree.
  return listing
    .split('\0\0')
    .slice(1)
    .map((entry) => entry.split('\0'))
    .map((fields) => ({ directory: nativePath(fields[0]!.slice('worktree '.length)), fields }));
}

async function registered(root: string, directory: string) {
  const record = (await worktrees(root)).find((entry) => entry.directory === directory);
  if (!record) return null;
  const branch = record.fields.find((field) => field.startsWith('branch refs/heads/'));
  check(
    branch && validProjectFolder(directory) && lstatSync(path.join(directory, '.git')).isFile(),
  );
  check(nativePath(await git(directory, 'rev-parse', '--show-toplevel')) === directory);
  const common = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
  check((await git(root, ...common)) === (await git(directory, ...common)));
  return branch.slice('branch refs/heads/'.length);
}

export async function planWorktree(
  root: string,
  card: CardCheckout,
  saved?: Worktree,
  others: readonly string[] = [],
) {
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
        (!saved.managed || treeOf(root, card.id, saved.branch).directory === saved.directory),
    );
    return saved;
  }
  const cards = await cardBranches(root);
  const own = [...cards].find(([, key]) => key === keyOf(card.id));
  const kept = own ? treeOf(root, card.id, own[0]) : plan;
  if ((own && !card.existing) || lstatSync(kept.directory, { throwIfNoEntry: false })) return kept;
  if (!card.existing)
    return (
      (card.title === undefined ? null : await namedTree(root, card, card.title, others)) ?? plan
    );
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
  // Another card keeps its folder even when someone switched the branch inside it.
  check(
    ![...cards.keys()].some(
      (name) => name === branch || folderOf(name) === path.basename(directory),
    ),
  );
  return { root, directory, branch, managed: false };
}

// The read-only plan goes in the permission prompt. Revalidate it under
// the reservation after approval, before writing anything or starting ACP.
export async function prepareWorktree(tree: Worktree, cardId: string) {
  const { root, directory, branch, managed } = tree;
  check(
    validProjectFolder(root) &&
      nativePath(await git(root, 'rev-parse', '--show-toplevel')) === root,
  );
  const parent = path.dirname(directory);
  if (lstatSync(parent, { throwIfNoEntry: false })) check(validProjectFolder(parent));
  const owned = !managed || (await ownsBranch(root, cardId, branch));
  const current = await registered(root, directory);
  if (current === null) {
    check(managed && !lstatSync(directory, { throwIfNoEntry: false }));
    const found = await git(root, 'branch', '--list', '--format=%(refname)', branch);
    check(!found || owned);
    // Git refuses a name that exists. The claim comes before the checkout, which can take minutes.
    if (!found) await git(root, 'branch', '--no-track', branch, 'HEAD');
    if (!owned) await claimBranch(root, cardId, branch);
    await git(root, 'worktree', 'add', directory, branch);
    check((await registered(root, directory)) === branch);
  } else check(current === branch && owned);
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
  if (!tree.managed || treeOf(root, cardId, branch).directory !== directory) return;
  if (!validProjectFolder(root) || !(await ownsBranch(root, cardId, branch))) return;
  if ((await registered(root, directory)) !== branch) return;
  if (await git(directory, 'status', '--porcelain', '--ignored', '--untracked-files=all')) return;
  await git(root, 'merge-base', '--is-ancestor', 'refs/heads/' + branch, 'HEAD');
  await git(root, 'worktree', 'remove', directory);
}
