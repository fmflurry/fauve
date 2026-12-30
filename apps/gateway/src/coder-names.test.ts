import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { coderJob, coderPoll } from '@fauve/shared';
import type { AgentCatalog } from './agent-catalog.js';
import { CodeSessions } from './coder.js';
import { openBotStore } from './store.js';
import {
  branchChoices,
  folderOf,
  freeBranch,
  namesFile,
  parseConvention,
  validBranch,
} from './coder-names.js';
import {
  cardCheckout,
  planWorktree,
  prepareWorktree,
  removeMergedWorktree,
  WorktreeNamesError,
} from './coder-worktrees.js';

const key = '0123456789abcdef01234567';
const team = parseConvention('{"branch":"<type>/[<id>-]<slug>"}')!;
const first = (title: string, workItem?: string, convention = team) =>
  branchChoices(convention, { title, workItem }, key)[0];

it.each([
  ['fix: empty cart', '12345', 'fix/12345-empty-cart'],
  ['fix(cart): empty cart', undefined, 'fix/empty-cart'],
  ['Feat(api)!: new route', undefined, 'feat/new-route'],
  ['Empty cart', '7', 'feat/7-empty-cart'],
  ['Checkout: the cart is empty', undefined, 'feat/checkout-the-cart-is-empty'],
  ['/ship [shop] fix: empty cart', undefined, 'fix/empty-cart'],
  ['L’été à Zoé: cœur & Straße', undefined, 'feat/l-ete-a-zoe-coeur-strasse'],
  ['修复购物车', undefined, 'feat/card-01234567'],
  ['fix:', undefined, 'fix/card-01234567'],
  ['fix: ' + 'cart '.repeat(20), undefined, 'fix/cart-cart-cart-cart-cart-cart-cart-cart'],
  ['a'.repeat(120), undefined, 'feat/' + 'a'.repeat(40)],
])('names %j with work item %s', (title, workItem, expected) => {
  expect(first(title, workItem)).toBe(expected);
});

it('uses the default type of the project, and reads it as a prefix too', () => {
  const own = parseConvention('{"branch":"<type>/<slug>","defaultType":"hotfix"}')!;
  expect(first('Empty cart', undefined, own)).toBe('hotfix/empty-cart');
  expect(first('hotfix: empty cart', undefined, own)).toBe('hotfix/empty-cart');
  expect(first('hotfix: empty cart')).toBe('feat/hotfix-empty-cart');
});

it.each([
  '../../etc/passwd',
  '--upload-pack=evil',
  '-b main',
  'a..b@{1}~^:?*[\\',
  'x.lock',
  'CON',
  'nul',
  'HEAD',
  'origin',
  'line\nbreak\0 ' + '\u202e',
  '$(rm -rf ~) `id`',
])('turns the hostile title %j into a plain name', (title) => {
  for (const pattern of ['<slug>', '<type>/[<id>-]<slug>', '<slug>/<type>']) {
    const convention = parseConvention(JSON.stringify({ branch: pattern }))!;
    const choices = branchChoices(convention, { title }, key);
    expect(choices.length).toBeGreaterThan(0);
    for (const branch of choices) {
      expect(validBranch(branch)).toBe(true);
      expect(folderOf(branch)).toMatch(/^[a-z0-9][a-z0-9_-]{0,90}$/);
      for (const part of [folderOf(branch), ...branch.split('/')])
        expect(part).not.toMatch(/^(con|nul|head)$/);
      expect(branch).not.toMatch(/^origin\//);
    }
  }
});

it('never gives a card the name another card gets without a file', () => {
  const plain = parseConvention('{"branch":"<slug>"}')!;
  const folder = 'fauve-' + 'a'.repeat(24);
  expect(first(folder, undefined, plain)).toBe(folder + '-012345');
  const cards = parseConvention('{"branch":"fauve/card-<slug>"}')!;
  expect(first('a'.repeat(24), undefined, cards)).toBe('fauve/card-' + 'a'.repeat(24) + '-012345');
});

it('reads a file saved with a byte order mark', () => {
  expect(parseConvention('\uFEFF{"branch":"<slug>"}')).toEqual({
    branch: '<slug>',
    defaultType: 'feat',
  });
});

it.each([
  '',
  'not json',
  '[]',
  '{}',
  '{"branch":"<type>/<id>-<slug>"}',
  '{"branch":"<type>"}',
  '{"branch":"<type>[/<id>-<slug>]"}',
  '{"branch":"<slug>-<slug>"}',
  '{"branch":"<type>/<slug>/"}',
  '{"branch":"/<slug>"}',
  '{"branch":"-<slug>"}',
  '{"branch":"../<slug>"}',
  '{"branch":"a b/<slug>"}',
  '{"branch":"C:/<slug>"}',
  '{"branch":"<slug>.lock"}',
  '{"branch":"<owner>/<slug>"}',
  '{"branch":"aux/<slug>"}',
  '{"branch":"<type>/<slug>","defaultType":"con"}',
  '{"branch":"origin/<slug>"}',
  '{"branch":"refs/heads/<slug>"}',
  '{"branch":"<slug>","defaulttype":"fix"}',
  '{"branch":"<slug>","defaultType":"--force"}',
  JSON.stringify({ branch: 'a'.repeat(60) + '<slug>' }),
])('refuses the file %s', (text) => {
  expect(parseConvention(text)).toBeNull();
});

it('adds the key of the card when a branch or folder has the name', () => {
  const choices = branchChoices(team, { title: 'fix: empty cart' }, key);
  const free = (branches: string[], busy = '') =>
    freeBranch(choices, branches, (branch) => folderOf(branch) === busy);
  expect(free(['main', 'fix/other'])).toBe('fix/empty-cart');
  expect(free(['Fix/Empty-Cart'])).toBe('fix/empty-cart-012345');
  expect(free(['fix-empty/cart'])).toBe('fix/empty-cart-012345');
  expect(free(['fix/empty-cart/part'])).toBe('fix/empty-cart-012345');
  expect(free([], 'fix-empty-cart')).toBe('fix/empty-cart-012345');
  expect(free(['fix/empty-cart', 'fix/empty-cart-012345'])).toBe('fix/empty-cart-' + key);
  expect(free(['fix'])).toBeUndefined();
});

it('reads the title and the work item number of a card', () => {
  const card = { id: 'c', title: 'fix: cart', description: 'See worktree /work/qa.' };
  const link = 'https://dev.azure.com/org/project/_workitems/edit/';
  expect(cardCheckout({ ...card, workItemUrl: link + '12345' })).toEqual({
    id: 'c',
    title: 'fix: cart',
    existing: '/work/qa',
    workItem: '12345',
  });
  for (const workItemUrl of [null, 'https://example.com/12345', link + '12345678901'])
    expect(cardCheckout({ ...card, workItemUrl }).workItem).toBeUndefined();
});

it('keeps the messages an older gateway or desktop sends valid', () => {
  const id = '6f8a3c1e-5a0b-4c57-9d0e-1c2b3a4d5e6f';
  expect(coderPoll.safeParse({ name: 'Mac', instance: id, active: [] }).success).toBe(true);
  const job = { id, project: 'Shop', directory: '/shop', agent: 'codex', prompt: 'x' };
  const parse = (card: unknown) => coderJob.safeParse({ ...job, instructions: 'x', card }).success;
  expect(parse({ id: 'c' })).toBe(true);
  expect(parse({ id: 'c', title: 'fix: cart', workItem: '1' })).toBe(true);
  expect(parse({ id: 'c', title: 'fix: cart', workItem: '--x' })).toBe(false);
});

// Git answers from files here, so these run without a repository. coder.test.ts has the real one.
// Each call starts a process, which is slow on a busy machine.
describe('a card worktree', { timeout: 30_000 }, () => {
  const folders: string[] = [];
  afterEach(() => {
    vi.unstubAllEnvs();
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  function project(names: string | null, branches: string[] = [], config = '') {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'names-')));
    folders.push(dir);
    const root = path.join(dir, 'shop');
    const bin = path.join(dir, 'bin');
    mkdirSync(path.join(root, '.git'), { recursive: true });
    mkdirSync(bin);
    const set = (file: string, text: string) => writeFileSync(path.join(bin, file), text);
    const get = (file: string) => readFileSync(path.join(bin, file), 'utf8');
    set('config.txt', config);
    set(
      'ls-tree.txt',
      names === null ? '' : `100644 blob ${'b'.repeat(40)}      ${names.length}\t${namesFile}\n`,
    );
    set('cat-file.txt', names ?? '');
    set('for-each-ref.txt', branches.join('\n') + '\n');
    set('branch.txt', '');
    set('status.txt', '');
    set('merge-base.txt', '');
    set('worktree.txt', '');
    set('calls.txt', '');
    // The first write of the config fails, as it does while another Git holds its lock.
    writeFileSync(
      path.join(bin, 'git'),
      `#!/bin/sh
cd_to=$(pwd -P)
cd "${bin}"
echo "$*" >> calls.txt
case "$1 $2 $3" in
  "rev-parse --show-toplevel "*) echo "$cd_to" ;;
  "rev-parse "*) echo common ;;
  "branch --no-track "*) echo "refs/heads/$3" > branch.txt ;;
  "worktree add "*)
    mkdir -p "$3" && echo gitdir > "$3/.git"
    printf 'worktree root\\0branch refs/heads/main\\0\\0worktree %s\\0branch refs/heads/%s\\0\\0' "$3" "$4" > worktree.txt ;;
  "worktree remove "*) rm -r "$3" ;;
  "config --local branch."*)
    [ -f locked ] || { touch locked; exit 255; }
    key=\${3%.*}
    printf '%s.fauvecard\\n%s\\0' "$key" "$4" >> config.txt ;;
  *) cat "$1.txt" ;;
esac
`,
      { mode: 0o755 },
    );
    vi.stubEnv('PATH', bin + path.delimiter + process.env['PATH']);
    return { root, set, get };
  }
  const convention = '{"branch":"<type>/[<id>-]<slug>"}';
  const today = async (root: string, id: string) => (await planWorktree(root, { id }))!;
  const mark = (id: string, branch: string, named = branch) =>
    `branch.${named}.fauvecard\n${id} ${branch}\0`;

  it('keeps the names of today without a file, or for a card without a title', async () => {
    const plain = project(null);
    expect(await planWorktree(plain.root, { id: 'one', title: 'fix: cart' })).toEqual({
      root: plain.root,
      directory: plain.root + '-wt/fauve-7692c3ad3540bb803c020b3a',
      branch: 'fauve/card-7692c3ad3540bb803c020b3a',
      managed: true,
    });
    const named = project(convention);
    expect((await today(named.root, 'one')).branch).toMatch(/^fauve\/card-/);
  });

  it('names two cards with the same title apart, also before Git knows the first', async () => {
    const { root } = project(convention, ['refs/heads/main', 'refs/remotes/origin/fix/cart']);
    const card = { title: 'fix: empty cart', workItem: '12' };
    const one = await planWorktree(root, { id: 'one', ...card });
    expect(one).toEqual({
      root,
      directory: root + '-wt/fix-12-empty-cart',
      branch: 'fix/12-empty-cart',
      managed: true,
    });
    expect((await planWorktree(root, { id: 'two', ...card }))?.branch).toMatch(
      /^fix\/12-empty-cart-[a-f0-9]{6}$/,
    );
    expect(await planWorktree(root, { id: 'one', ...card })).toEqual(one);
    expect((await planWorktree(root, { id: 'three', title: 'fix: cart' }))?.branch).toMatch(
      /^fix\/cart-[a-f0-9]{6}$/,
    );
  });

  it('never hides a remote branch behind a local one', async () => {
    const { root } = project('{"branch":"upstream/<slug>"}', ['refs/remotes/upstream/main']);
    expect((await planWorktree(root, { id: 'one', title: 'main' }))?.branch).toMatch(
      /^upstream\/main-[a-f0-9]{6}$/,
    );
    const plain = project('{"branch":"<slug>"}', ['refs/remotes/upstream/main']);
    expect((await planWorktree(plain.root, { id: 'two', title: 'upstream' }))?.branch).toMatch(
      /^upstream-[a-f0-9]{6}$/,
    );
  });

  it('leaves the name another card has saved, even when its branch is gone', async () => {
    const { root } = project(convention);
    const card = { id: 'one', title: 'fix: cart' };
    expect((await planWorktree(root, card, undefined, ['fix/cart']))?.branch).toMatch(
      /^fix\/cart-[a-f0-9]{6}$/,
    );
  });

  it('asks the store for the names other cards have saved', async () => {
    const { root } = project(convention);
    const store = openBotStore(path.join(path.dirname(root), 'store.db'));
    try {
      const saved = vi.spyOn(store, 'savedBranches').mockReturnValue(['fix/cart']);
      const createdAt = new Date().toISOString();
      const coder = store.createBot({ id: 'coder', name: 'Coder', createdAt, templateId: 'coder' });
      const target = { id: 'shop', project: 'shop', directory: root, machine: 'Mac' };
      const sessions = new CodeSessions(
        [{ ...target, location: 'gateway', agent: 'codex' }],
        root,
        root,
        store,
      );
      const agents: AgentCatalog = {
        has: () => true,
        list: () => [],
        resolve: () => ({ kind: 'ready', provider: { id: 'acp', async *complete() {} } }),
      };
      const signal = new AbortController().signal;
      const approve = vi.fn(async (_summary: string) => false);
      const card = { id: 'new', title: 'fix: cart' };
      await sessions.start(agents, coder, 'shop', 'Fix the cart', {
        signal,
        approve,
        permission: vi.fn(),
        status: vi.fn(),
        checkout: { card, signal, started: vi.fn(), waiting: vi.fn() },
      });
      expect(saved).toHaveBeenCalledWith(root, 'new');
      expect(approve.mock.calls[0]?.[0]).toMatch(/^Git branch: fix\/cart-[a-f0-9]{6}$/m);
    } finally {
      store.close();
    }
  });

  it('leaves the path of a worktree whose folder was deleted by hand', async () => {
    const { root, set } = project(convention);
    set(
      'worktree.txt',
      `worktree root\0branch refs/heads/main\0\0worktree ${root}-wt/fix-cart\0branch refs/heads/qa\0\0`,
    );
    expect((await planWorktree(root, { id: 'one', title: 'fix: cart' }))?.branch).toMatch(
      /^fix\/cart-[a-f0-9]{6}$/,
    );
  });

  it('keeps the branch of a card without a database, whatever changes', async () => {
    const { root, set } = project(convention);
    const key = (await today(root, 'one')).branch.slice('fauve/card-'.length);
    set('config.txt', mark(key, 'fix/cart') + mark(key, 'fix/cart', 'backup'));
    for (const names of [convention, '{"branch":"<slug>"}', 'broken', null]) {
      if (names === null) set('ls-tree.txt', '');
      else set('cat-file.txt', names);
      expect(await planWorktree(root, { id: 'one', title: 'feat: other' })).toMatchObject({
        branch: 'fix/cart',
        directory: root + '-wt/fix-cart',
      });
    }
  });

  it('keeps the names a card got before the project had a file', async () => {
    const { root, set } = project(convention);
    const plan = await today(root, 'one');
    set('for-each-ref.txt', 'refs/heads/' + plan.branch + '\n');
    expect(await planWorktree(root, { id: 'one', title: 'fix: cart' })).toEqual(plan);
  });

  it('refuses a broken file with a message that names it', async () => {
    const { root, set } = project('{"branch":"<type>"}');
    const plan = () => planWorktree(root, { id: 'one', title: 'fix: cart' });
    await expect(plan()).rejects.toThrow(WorktreeNamesError);
    await expect(plan()).rejects.toThrow(namesFile);
    set('ls-tree.txt', `120000 blob ${'b'.repeat(40)}      12\t${namesFile}\n`);
    set('cat-file.txt', convention);
    await expect(plan()).rejects.toThrow(namesFile);
  });

  it('claims the branch it creates, reuses it, and removes it only for its card', async () => {
    const { root, get } = project(convention);
    const plan = async () => (await planWorktree(root, { id: 'one', title: 'fix: cart' }))!;
    const tree = await plan();
    await prepareWorktree(tree, 'one');
    const added = `worktree add ${tree.directory} fix/cart`;
    expect(
      get('calls.txt')
        .split('\n')
        .filter((call) => call === added),
    ).toHaveLength(1);
    expect(get('config.txt')).toBe(mark('7692c3ad3540bb803c020b3a', 'fix/cart'));
    expect(await plan()).toEqual(tree);
    await prepareWorktree(tree, 'one');
    expect(
      get('calls.txt')
        .split('\n')
        .filter((call) => call === added),
    ).toHaveLength(1);
    await expect(prepareWorktree(tree, 'two')).rejects.toThrow('Check the card worktree');
    await removeMergedWorktree(tree, 'two');
    expect(existsSync(tree.directory)).toBe(true);
    await removeMergedWorktree(tree, 'one');
    expect(existsSync(tree.directory)).toBe(false);
  });

  it('finds a worktree whose path Git spells another way, as it does on Windows', async () => {
    const { root, set, get } = project(convention);
    const tree = (await planWorktree(root, { id: 'one', title: 'fix: cart' }))!;
    await prepareWorktree(tree, 'one');
    set('worktree.txt', get('worktree.txt').replace('-wt/', '-wt/./'));
    await prepareWorktree(tree, 'one');
    expect(get('calls.txt').match(/^worktree add /gm)).toHaveLength(1);
  });

  it('never adopts a branch that appeared since the plan, or whose claim is gone', async () => {
    const { root, set, get } = project(convention);
    const tree = (await planWorktree(root, { id: 'one', title: 'fix: cart' }))!;
    set('branch.txt', 'refs/heads/fix/cart\n');
    await expect(prepareWorktree(tree, 'one')).rejects.toThrow('Check the card worktree');
    expect(get('calls.txt')).not.toContain('worktree add');
    expect(get('config.txt')).toBe('');
  });

  it('refuses the folder of another card in the text of a card', async () => {
    const { root, set } = project(convention, [], mark('a'.repeat(24), 'fix/cart'));
    const directory = root + '-wt/fix-cart';
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, '.git'), 'gitdir');
    const plan = (branch: string) => {
      set(
        'worktree.txt',
        `worktree root\0branch refs/heads/main\0\0worktree ${directory}\0branch refs/heads/${branch}\0\0`,
      );
      return planWorktree(root, { id: 'one', title: 'Fix', existing: directory });
    };
    await expect(plan('fix/cart')).rejects.toThrow('Check the card worktree');
    await expect(plan('switched')).rejects.toThrow('Check the card worktree');
    set('config.txt', '');
    expect(await plan('qa')).toEqual({ root, directory, branch: 'qa', managed: false });
  });

  it('accepts a saved name only with the folder that belongs to it', async () => {
    const { root } = project(null);
    const saved = {
      root,
      directory: root + '-wt/fix-cart',
      branch: 'fix/cart',
      managed: true,
    };
    expect(await planWorktree(root, { id: 'one' }, saved)).toBe(saved);
    for (const change of [
      { directory: root + '-wt/other' },
      { branch: '../cart', directory: root + '-wt/..-cart' },
      { branch: '--force', directory: root + '-wt/--force' },
    ])
      await expect(planWorktree(root, { id: 'one' }, { ...saved, ...change })).rejects.toThrow(
        'Check the card worktree',
      );
  });
});
