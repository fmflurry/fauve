import { STATUS_CODES } from 'node:http';
import {
  boardCardsMax,
  codeCommand,
  isPullRequestRepo,
  parsePullRequest,
  pullRequestLinks,
  qualifiedPullRequest,
  type BoardCard,
} from '@fauve/shared';
import { ghBoardSource, type BoardSource } from './board-github.js';
import type { BoardStore } from './board-store.js';
import { ghPrSource, type PrSnapshot, type PrSource } from './pr-watch.js';
import { printable } from './printable.js';

const githubPull =
  /\bhttps?:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100})\/pull\/([1-9]\d{0,9})\b(?:\/(?:files|commits|checks))?\/?(?:[?#][^\s,)\]]*)?/gi;
const listedPull = /(?:[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100})?#[1-9]\d{0,9}\b/gi;
const separator = /\s*(?:,\s*(?:and|et)?|&|and|et|→|->|\+)\s*/i;
const numberedPulls = new RegExp(
  String.raw`\b(?:PRs?|pull requests?)(?:\b|(?=\d))\s*(?:[:-]\s*)?(?:(${listedPull.source})|([1-9]\d{0,9}\b(?!\/)))` +
    String.raw`((?:${separator.source}${listedPull.source})*)`,
  'gi',
);

export function singlePullRequest(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const number = /^(?:PR\s*)?#([1-9]\d{0,9})$/i.exec(text);
  if (number) return '#' + number[1];
  return qualifiedPullRequest(text);
}

const bare = (link: string) => link.startsWith('#');

type PullText = string | { text: string; reviewed: Record<string, string | null> | null };

function mayInferRepository(card: PullText): boolean {
  return typeof card === 'string' || card.reviewed === null;
}

function mentions(input: PullText): string[] {
  const { text, reviewed } = typeof input === 'string' ? { text: input, reviewed: null } : input;
  const links = new Set<string>();
  const numbers = new Set<string>();
  const normalized = text.replace(githubPull, (url, repo: string, number: string) => {
    if (!isPullRequestRepo(repo)) return url;
    const link = repo.toLowerCase() + '#' + number;
    links.add(link);
    return link;
  });
  for (const match of normalized.matchAll(numberedPulls)) {
    const [, first, plain, rest] = match;
    if (plain) {
      const after = normalized.slice(match.index + match[0].length).trimStart();
      const status = STATUS_CODES[Number(plain)];
      if (
        !rest &&
        ((match[0].includes(':') && /^(?:tests?|checks?|files?|commits?)\b/i.test(after)) ||
          (status && after.startsWith(status)))
      )
        continue;
      numbers.add('#' + plain);
    }
    for (const [token] of ((first ?? '') + rest).matchAll(listedPull)) {
      if (bare(token)) numbers.add(token);
      else if (parsePullRequest(token)) links.add(token.toLowerCase());
    }
  }
  for (const link of links) numbers.delete(link.slice(link.indexOf('#')));
  for (const number of numbers) {
    const target = reviewed?.[number];
    if (target !== null) links.add(target ?? number);
  }
  return [...links];
}

// A pull request is its repository and its number. A number in the same text as a full link with that number is
// its short form. Any other number is in the repository the card was checked out from. When none is known, the
// only one the card's links name counts, for a card that ships (which passes the other links it knows) or for
// a number one of them has. Otherwise it stays bare: the same number elsewhere is another pull request.
// `checkouts` holds the repositories of the card's checkouts, with '' when one of them is unknown.
export function pullRequests(
  text: PullText,
  previous: readonly string[] = [],
  shipping?: readonly string[],
  checkouts: readonly string[] = [],
): string[] {
  const links = new Set(previous.map((link) => singlePullRequest(link) ?? link));
  for (const link of mentions(text)) links.add(link);
  return resolveNumbers(links, checkouts, shipping, shipping !== undefined);
}

function resolveNumbers(
  links: Set<string>,
  checkouts: readonly string[],
  context: readonly string[] | undefined,
  infer: boolean,
): string[] {
  const named = new Set([...links, ...(context ?? [])].filter((link) => !bare(link)));
  const checkedOut = checkouts.some(Boolean);
  const repos = new Set(checkedOut ? checkouts : [...named].map((link) => link.split('#')[0]!));
  const repo = repos.size === 1 ? [...repos][0]! : '';
  const resolved = [...links].map((link) =>
    bare(link) && (checkedOut || infer || named.has(repo + link)) ? repo + link : link,
  );
  return [...new Set(resolved)];
}

// A pull request the card's text already names is context, such as the one it follows up on. A number in that
// text whose repository is unknown could be any of them.
export function ownPulls(
  report: string,
  card: PullText,
  saved: readonly string[],
  checkouts: readonly string[] = [],
): string[] {
  const known = mayInferRepository(card) ? [...pullRequests(card), ...saved] : undefined;
  const named = pullRequests(report, [], known, checkouts);
  const given = pullRequests(card, [], known && [...known, ...named], checkouts);
  return named.filter(
    (link) => !given.includes(link) && !given.includes(link.replace(/^.*#/, '#')),
  );
}

// Gives the numbers of `ownPulls` their repository, which can be learned after the report. One that becomes a
// link the card's text names is context after all.
export function resolveOwnPulls(
  own: readonly string[],
  card: PullText,
  others: readonly string[] | undefined,
  checkouts: readonly string[],
): string[] {
  const given = pullRequests(card);
  return resolveNumbers(
    new Set(own),
    checkouts,
    others,
    !!others && mayInferRepository(card),
  ).filter((link) => own.includes(link) || !given.includes(link));
}

export function expectsPullRequest(
  card: Pick<BoardCard, 'title' | 'description'>,
  report: string,
): boolean {
  return (
    codeCommand(card.title) ||
    codeCommand(card.description) ||
    /\b(?:PRs?|pull requests?)\b/i.test([card.title, card.description].join('\n')) ||
    /\bPRs?\b|\b(?:opened|created|submitted) (?:a |the )?pull request\b|\bpull request (?:opened|created|ready)\b|^(?:the )?pull request is (?:open|closed|merged)\b/im.test(
      report,
    )
  );
}

const queriesPerPoll = 16;
const concurrency = 4;

type MergeResult = 'merged' | 'unavailable' | { unmerged: string };

async function readPull(link: string, sourceFor: BoardSource): Promise<PrSnapshot | null> {
  const pull = parsePullRequest(link);
  if (!pull) return null;
  const pr = await sourceFor(pull.repo)
    .get(Number(pull.number))
    .catch(() => null);
  return pr?.number === Number(pull.number) ? pr : null;
}

async function readPulls(
  links: readonly string[],
  sourceFor: BoardSource,
): Promise<{ link: string; pr: PrSnapshot | null }[]> {
  const pulls: { link: string; pr: PrSnapshot | null }[] = [];
  for (let i = 0; i < links.length; i += concurrency) {
    const batch = links.slice(i, i + concurrency);
    pulls.push(
      ...(await Promise.all(
        batch.map(async (link) => ({ link, pr: await readPull(link, sourceFor) })),
      )),
    );
  }
  return pulls;
}

async function checkPull(link: string, sourceFor: BoardSource): Promise<MergeResult> {
  const pr = await readPull(link, sourceFor);
  if (!pr) return 'unavailable';
  return pr.state === 'merged' ? 'merged' : { unmerged: link };
}

type Watcher = { config: { repo: string }; source?: PrSource } | undefined;

const sourcesOf =
  <T extends Pick<PrSource, 'get'>>(watcher: Watcher, otherSource: (repo: string) => T) =>
  (project: string): PrSource | T =>
    project === watcher?.config.repo.toLowerCase() && watcher.source
      ? watcher.source
      : otherSource(project);

function unclearPull(links: readonly string[], checkedOut: boolean): { refused: string } | null {
  const link = links.find(bare);
  return link && (checkedOut || !links.every(bare))
    ? { refused: `Fauve does not know which repository PR ${link} is in.` }
    : null;
}

export async function checkCardPulls(
  links: readonly string[],
  watcher: Watcher,
  otherSource: BoardSource = ghBoardSource,
  checkedOut = false,
): Promise<MergeResult | { refused: string }> {
  const sourceFor = sourcesOf(watcher, otherSource);
  const unique = pullRequestLinks(links, watcher?.config.repo, checkedOut);
  const unclear = unclearPull(unique, checkedOut);
  if (unclear) return unclear;
  for (let i = 0; i < unique.length; i += concurrency) {
    const batch = unique.slice(i, i + concurrency);
    const results = await Promise.all(batch.map((link) => checkPull(link, sourceFor)));
    const pending = results.find((result) => typeof result === 'object');
    if (pending) return pending;
    if (results.includes('unavailable')) return 'unavailable';
  }
  return 'merged';
}

const mostMerges = 20;
const reasonMaxLength = 300;
const brief = (text: string) => printable(text).slice(0, reasonMaxLength);

function mergeBlocker(pr: PrSnapshot): string | null {
  if (pr.state === 'closed') return 'is closed';
  if (pr.draft) return 'is still a draft';
  if (pr.mergeable === 'CONFLICTING') return 'has conflicts';
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return 'has changes requested';
  if (pr.reviewDecision === 'REVIEW_REQUIRED') return 'still needs a review';
  if (pr.checks === 'failure') return `failed its checks (${brief(pr.failedChecks.join(', '))})`;
  if (pr.checks === 'pending') return 'still has checks running';
  return null;
}

type LinkedPull = { link: string; repo: string; pr: PrSnapshot };

// Merged now, such a pull request would land in the other's branch and never reach the main one.
function stackBlocker({ link, repo, pr }: LinkedPull, pulls: readonly LinkedPull[]): string | null {
  const under = pulls.find(
    (other) =>
      other.link !== link && other.repo === repo && !other.pr.fork && other.pr.branch === pr.base,
  );
  if (!under) return null;
  return under.pr.state === 'merged'
    ? `would merge into the branch of PR ${under.link}, which has already merged. Change its base on GitHub first`
    : `is stacked on PR ${under.link}`;
}

function ghRefusal(error: unknown): string {
  const [first = ''] = (error instanceof Error ? error.message : String(error)).split('\n');
  return brief(first.replace(/^gh \w+ \w+: (?:X )?/, '')).replace(/\.$/, '');
}

async function mergeInTurn(
  open: readonly LinkedPull[],
  sourceFor: (repo: string) => PrSource,
): Promise<'merged' | { refused: string }> {
  let merged = '';
  for (const { link, repo, pr } of open) {
    const refusal = await sourceFor(repo)
      .merge(pr)
      .then(() => null, ghRefusal);
    const latest = await readPull(link, sourceFor);
    if (!latest) {
      const detail = refusal === null ? '' : ` (${refusal})`;
      return { refused: `${merged}GitHub did not confirm the merge of PR ${link}${detail}.` };
    }
    if (latest.state !== 'merged') {
      return {
        refused:
          refusal === null
            ? `${merged}GitHub accepted PR ${link} but has not merged it yet.`
            : `${merged}GitHub refused to merge PR ${link}: ${refusal}.`,
      };
    }
    merged += `PR ${link} merged. `;
  }
  return 'merged';
}

export async function mergeCardPulls(
  links: readonly string[],
  watcher: Watcher,
  otherSource: (repo: string) => PrSource = ghPrSource,
  checkedOut = false,
): Promise<'merged' | 'unavailable' | { refused: string }> {
  const targets = pullRequestLinks(links, watcher?.config.repo, checkedOut);
  const unclear = unclearPull(targets, checkedOut);
  if (unclear) return unclear;
  if (targets.length > mostMerges) {
    return {
      refused: `The card links ${targets.length} pull requests, and one merge takes ${mostMerges} at most.`,
    };
  }
  const sourceFor = sourcesOf(watcher, otherSource);
  const pulls: LinkedPull[] = [];
  for (const { link, pr } of await readPulls(targets, sourceFor)) {
    if (!pr) return 'unavailable';
    pulls.push({ link, repo: link.split('#')[0]!, pr });
  }
  const open = pulls.filter(({ pr }) => pr.state !== 'merged');
  for (const pull of open) {
    const blocker = mergeBlocker(pull.pr) ?? stackBlocker(pull, pulls);
    if (blocker) return { refused: `PR ${pull.link} ${blocker}.` };
  }
  return mergeInTurn(open, sourceFor);
}

type OwnPulls = ReturnType<BoardStore['cardsAwaitingMerge']>[number]['own'];

function coversRun(own: OwnPulls, merged: ReadonlyMap<string, string | null>) {
  // A merge from before the run or a link added later cannot prove the work of that run.
  return (
    !own ||
    own.pulls.some((link) => {
      const time = merged.get(link);
      return time && Date.parse(time) >= Date.parse(own.since);
    })
  );
}

export type CardChecks = {
  readonly repo?: string;
  readonly sourceFor?: BoardSource;
  readonly onMerged?: (card: BoardCard) => Promise<void>;
};

export async function inspectCardPulls(card: BoardCard, checks: CardChecks) {
  const links = pullRequestLinks(card.pullRequests ?? [], checks.repo, card.checkedOut);
  const rows = await readPulls(links, checks.sourceFor ?? ghBoardSource);
  const pulls = rows.map(({ link, pr }) => ({
    link,
    state: pr?.state ?? (bare(link) ? 'unknown_repo' : 'unavailable'),
  }));
  const merged = new Map(
    rows.flatMap(({ link, pr }) => (pr?.state === 'merged' ? [[link, pr.mergedAt] as const] : [])),
  );
  return {
    pulls,
    confirmed: (own: OwnPulls) =>
      links.length > 0 && links.length === merged.size && coversRun(own, merged),
  };
}

export function boardMergeCheck(
  store: BoardStore,
  repo: string,
  clock: () => Date,
  runReady: (boardId: string) => void,
  otherSource: BoardSource = ghBoardSource,
  onMerged?: (cardId: string) => Promise<void> | undefined,
) {
  const merged = new Map<string, string | null>();
  const defaultRepo = repo.toLowerCase();
  let offset = 0;

  return async (
    known: ReadonlyMap<number, PrSnapshot> = new Map(),
    source?: PrSource,
  ): Promise<void> => {
    const cards = store.cardsAwaitingMerge().map((waiting) => ({
      ...waiting,
      pulls: pullRequestLinks(
        waiting.card.pullRequests ?? [],
        defaultRepo,
        waiting.card.checkedOut,
      ),
    }));
    const links = new Set(cards.flatMap(({ pulls }) => pulls.filter((link) => !bare(link))));
    for (const link of merged.keys()) {
      if (!links.has(link)) merged.delete(link);
    }
    const pending: string[] = [];
    for (const link of links) {
      const [project, id] = link.split('#');
      const snapshot = project === defaultRepo ? known.get(Number(id)) : undefined;
      if (snapshot?.state === 'merged') merged.set(link, snapshot.mergedAt);
      if (!snapshot && !merged.has(link)) pending.push(link);
    }
    const sourceFor = (project: string) =>
      project === defaultRepo && source ? source : otherSource(project);
    const check = async (link: string) => {
      const pr = await readPull(link, sourceFor);
      if (pr?.state === 'merged') merged.set(link, pr.mergedAt);
    };
    const batch = pending.slice(offset).concat(pending.slice(0, offset)).slice(0, queriesPerPoll);
    offset = (offset + batch.length) % (pending.length || 1);
    for (let i = 0; i < batch.length; i += concurrency) {
      await Promise.all(batch.slice(i, i + concurrency).map(check));
    }
    const boards = new Set<string>();
    for (const { card, own, pulls } of cards) {
      if (pulls.length === 0 || !pulls.every((link) => merged.has(link))) continue;
      if (!coversRun(own, merged)) continue;
      const moved = store.moveCard(
        card.boardId,
        card.id,
        'done',
        boardCardsMax,
        clock().toISOString(),
        { verified: card },
      );
      if (typeof moved === 'object' && moved?.column === 'done') {
        boards.add(card.boardId);
        await onMerged?.(card.id);
      }
    }
    for (const id of boards) {
      if (store.getBoard(id)?.autoRun) runReady(id);
    }
  };
}
