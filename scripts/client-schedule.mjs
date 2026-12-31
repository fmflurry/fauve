import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { verifyFeed } from './client-feed.mjs';
import { compareVersions, currentVersion } from './version.mjs';

/**
 * Picks the commit the daily workflow releases, or the reason to release nothing. `commits` are the
 * master commits that carry `version`, newest first: the promotion commit of an earlier release can
 * sit on top without a ci run of its own.
 */
export function planRelease({ version, released, commits, tagged, github }) {
  const tag = `client-v${version}`;
  if (compareVersions(version, released) <= 0) {
    return { skip: `client-v${released} is the latest client and master is at ${version}.` };
  }
  if (github.releasing(tag)) return { skip: `${tag} is being released.` };
  if (github.published(tag)) {
    throw new Error(`${tag} is published but not promoted. Rerun the promote job of its release.`);
  }
  // A tag without a release is a failed attempt: try that commit again.
  const sha = commits.find((commit) => (!tagged || commit === tagged) && github.passed(commit));
  if (!sha) return { skip: `ci has not succeeded on a master commit that can become ${tag}.` };
  return { tag, sha, create: !tagged };
}

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
const lines = (text) => text.split('\n').filter(Boolean);

function commitsAt(version) {
  const found = [];
  for (const sha of lines(run('git', ['rev-list', '--first-parent', 'HEAD']))) {
    if (JSON.parse(run('git', ['show', `${sha}:package.json`])).version !== version) break;
    found.push(sha);
  }
  return found;
}

function taggedCommit(tag) {
  return lines(run('git', ['tag', '--list', tag])).length
    ? run('git', ['rev-parse', `refs/tags/${tag}^{commit}`])
    : null;
}

function githubState(repository) {
  const get = (path, jq) => run('gh', ['api', `repos/${repository}/${path}`, '--jq', jq]);
  return {
    releasing: (tag) =>
      lines(
        get(
          `actions/workflows/client-release.yml/runs?branch=${tag}&per_page=20`,
          '.workflow_runs[].status',
        ),
      ).some((status) => status !== 'completed'),
    published: (tag) =>
      lines(get('releases?per_page=100', '.[].tag_name')).some((name) => name === tag),
    passed: (sha) =>
      Number(
        get(
          `actions/workflows/ci.yml/runs?branch=master&event=push&status=success&head_sha=${sha}`,
          '.total_count',
        ),
      ) > 0,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const scripts = dirname(fileURLToPath(import.meta.url));
  const version = currentVersion(resolve(scripts, '..'));
  const feed = verifyFeed(readFileSync(join(scripts, 'client-update.txt'), 'utf8'));
  const plan = planRelease({
    version,
    released: feed.tag.slice('client-v'.length),
    commits: commitsAt(version),
    tagged: taggedCommit(`client-v${version}`),
    github: githubState(process.env.GITHUB_REPOSITORY),
  });
  process.stdout.write(`${plan.skip ?? `Release ${plan.tag} from ${plan.sha}.`}\n`);
  if (plan.tag && process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `tag=${plan.tag}\nsha=${plan.sha}\ncreate=${plan.create}\n`,
    );
  }
}
