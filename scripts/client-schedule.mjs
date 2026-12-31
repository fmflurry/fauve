import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { verifyFeed } from './client-feed.mjs';
import { compareVersions, currentVersion } from './version.mjs';

/**
 * Picks the commit the daily workflow releases, or the reason to release nothing. `commits` are the
 * master commits that carry `version`, newest first. Only the latest one with a ci run counts: the
 * promotion commit of an earlier release has none, and an older green commit may be reverted since.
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
  const sha = commits.find((commit) => github.ci(commit) !== '');
  if (!sha || github.ci(sha) !== 'success') {
    return { skip: `ci has not succeeded on the latest master commit for ${tag}.` };
  }
  // A tag without a release is a failed attempt: try it again, but never move it.
  if (tagged && tagged !== sha) {
    throw new Error(`${tag} marks an older commit and was never published. Merge a new version.`);
  }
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
    // The conclusion of the last run, its status while it runs, or nothing without a run.
    ci: (sha) =>
      get(
        `actions/workflows/ci.yml/runs?branch=master&event=push&per_page=1&head_sha=${sha}`,
        '.workflow_runs[0] | .conclusion // .status // ""',
      ),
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
