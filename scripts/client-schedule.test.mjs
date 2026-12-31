import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { URL } from 'node:url';
import { planRelease } from './client-schedule.mjs';

const plan = ({ ci = {}, releasing = false, published = false, ...rest } = {}) =>
  planRelease({
    version: '0.245.0',
    released: '0.241.2',
    commits: ['promotion', 'merge', 'older'],
    tagged: null,
    github: {
      ci: (sha) => ci[sha] ?? '',
      releasing: () => releasing,
      published: () => published,
    },
    ...rest,
  });

describe('the daily client release', () => {
  it('does nothing, without asking GitHub, unless master is newer than the signed feed', () => {
    const github = new Proxy({}, { get: () => assert.fail('asked GitHub') });
    for (const released of ['0.245.0', '0.246.0']) {
      assert.match(plan({ released, github }).skip, /latest client/);
    }
  });

  it('releases the latest commit that ci checked, below a promotion commit without a run', () => {
    assert.deepEqual(plan({ ci: { merge: 'success', older: 'success' } }), {
      tag: 'client-v0.245.0',
      sha: 'merge',
      create: true,
    });
  });

  it('never falls back to an older green commit, which may be reverted since', () => {
    for (const state of ['failure', 'cancelled', 'in_progress', 'queued']) {
      const waiting = plan({ ci: { merge: state, older: 'success' } });
      assert.match(waiting.skip, /ci has not succeeded/, state);
      assert.equal(waiting.tag, undefined);
    }
    assert.match(plan().skip, /ci has not succeeded/);
  });

  it('retries a failed release from its own tag and never moves the tag', () => {
    const ci = { merge: 'success', older: 'success' };
    assert.deepEqual(plan({ tagged: 'merge', ci }), {
      tag: 'client-v0.245.0',
      sha: 'merge',
      create: false,
    });
    for (const tagged of ['older', 'elsewhere']) {
      assert.throws(() => plan({ tagged, ci }), /marks an older commit/);
    }
  });

  it('leaves a running release alone and reports one that was never promoted', () => {
    assert.match(plan({ releasing: true, published: true }).skip, /being/);
    assert.throws(() => plan({ published: true }), /not promoted/);
  });
});

it('the release workflow accepts the dispatch and still publishes from a client tag only', () => {
  const workflow = (name) =>
    readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
  assert.match(
    workflow('client-schedule.yml'),
    /gh workflow run client-release\.yml --ref "\$TAG"/,
  );
  const release = workflow('client-release.yml');
  assert.match(release, /^ {2}workflow_dispatch:$/m);
  assert.match(release, /tags: \['client-v\*'\]/);
  const publish = /^ {2}publish:\n {4}if: (.*)$/m.exec(release)?.[1];
  assert.match(publish, /startsWith\(github\.ref, 'refs\/tags\/client-v'\)/);
  assert.match(publish, /github\.event_name != 'pull_request'/);
});
