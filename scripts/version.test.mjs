import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkBump,
  currentVersion,
  nextVersion,
  readVersions,
  ruleForTitle,
  versionFiles,
  writeVersion,
} from './version.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function copyOfVersionFiles() {
  const root = mkdtempSync(join(tmpdir(), 'fauve-version-'));
  for (const file of versionFiles) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    cpSync(join(repoRoot, file.path), join(root, file.path));
  }
  return root;
}

describe('ruleForTitle', () => {
  it('asks a minor bump for a feature', () => {
    assert.equal(ruleForTitle('feat(chat): show attached files (#138)'), 'minor');
    assert.equal(ruleForTitle('feat: add tabs'), 'minor');
  });

  it('asks a patch bump for a fix or a perf change', () => {
    assert.equal(ruleForTitle('fix(browser): sign a plain user agent (#137)'), 'patch');
    assert.equal(ruleForTitle('perf(gateway): read usage once'), 'patch');
  });

  it('never asks a major bump, even for a breaking change', () => {
    assert.equal(ruleForTitle('feat(shared)!: protocol version 2'), 'minor');
    assert.equal(ruleForTitle('fix!: drop the old route'), 'patch');
  });

  it('asks nothing for the other types and for a title with no type', () => {
    for (const title of [
      'docs: explain pairing',
      'chore(deps): bump vitest',
      'refactor(desktop): split the panel',
      'test: cover the outbox',
      'ci: cache pnpm',
      'Merge branch master',
      'feature: not a conventional type',
      'Feat: capital letter',
      'feat:no space',
      'Revert "feat(chat): show attached files"',
    ]) {
      assert.equal(ruleForTitle(title), 'none', title);
    }
  });

  it('lets a chore(release) pull request set the version by hand', () => {
    assert.equal(ruleForTitle('chore(release): 1.0.0'), 'release');
  });
});

describe('nextVersion', () => {
  it('adds one to the minor and resets the patch', () => {
    assert.equal(nextVersion('0.1.0', 'minor'), '0.2.0');
    assert.equal(nextVersion('0.1.4', 'minor'), '0.2.0');
    assert.equal(nextVersion('0.9.0', 'minor'), '0.10.0');
  });

  it('adds one to the patch', () => {
    assert.equal(nextVersion('0.1.0', 'patch'), '0.1.1');
    assert.equal(nextVersion('0.2.9', 'patch'), '0.2.10');
  });

  it('refuses a version that is not three plain numbers', () => {
    assert.throws(() => nextVersion('0.1', 'patch'), /0\.1/);
    assert.throws(() => nextVersion('v0.1.0', 'patch'), /v0\.1\.0/);
    assert.throws(() => nextVersion('0.1.0-beta', 'minor'), /beta/);
  });

  it('refuses an unknown bump', () => {
    assert.throws(() => nextVersion('0.1.0', 'major'), /major/);
  });
});

describe('checkBump', () => {
  it('accepts a feature that moves the minor by one', () => {
    assert.equal(checkBump({ base: '0.1.3', head: '0.2.0', title: 'feat: tabs' }), null);
  });

  it('accepts a fix that moves the patch by one', () => {
    assert.equal(checkBump({ base: '0.1.3', head: '0.1.4', title: 'fix: tabs' }), null);
  });

  it('refuses a feature with no bump, a patch bump, or a jump of two', () => {
    for (const head of ['0.1.3', '0.1.4', '0.3.0', '1.0.0']) {
      const problem = checkBump({ base: '0.1.3', head, title: 'feat: tabs' });
      assert.match(problem, /0\.2\.0/, head);
      assert.match(problem, /version:bump minor/, head);
    }
  });

  it('refuses a fix with no bump or a minor bump', () => {
    for (const head of ['0.1.3', '0.2.0']) {
      const problem = checkBump({ base: '0.1.3', head, title: 'fix: tabs' });
      assert.match(problem, /0\.1\.4/, head);
      assert.match(problem, /version:bump patch/, head);
    }
  });

  it('refuses a version change in a pull request that is neither a feature nor a fix', () => {
    assert.equal(checkBump({ base: '0.1.3', head: '0.1.3', title: 'docs: pairing' }), null);
    assert.match(checkBump({ base: '0.1.3', head: '0.1.4', title: 'docs: pairing' }), /0\.1\.3/);
  });

  it('lets chore(release) keep or raise the version, never lower it', () => {
    const title = 'chore(release): 1.0.0';
    assert.equal(checkBump({ base: '0.9.2', head: '1.0.0', title }), null);
    assert.equal(checkBump({ base: '0.9.2', head: '0.9.2', title }), null);
    assert.match(checkBump({ base: '0.9.2', head: '0.9.1', title }), /lower/);
    assert.match(checkBump({ base: '0.10.0', head: '0.9.0', title }), /lower/);
  });
});

function repositoryWithBump(bump, subject) {
  const root = copyOfVersionFiles();
  writeFileSync(
    join(root, 'CHANGELOG.md'),
    `# Changelog\n\n## ${currentVersion(root)}\n\n- Previous release.\n`,
  );
  mkdirSync(join(root, 'scripts'), { recursive: true });
  cpSync(join(repoRoot, 'scripts/version.mjs'), join(root, 'scripts/version.mjs'));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd: root, stdio: 'pipe' },
    );
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '--no-verify', '-m', 'chore: start');
  if (bump) {
    execFileSync('node', ['scripts/version.mjs', 'bump', bump, 'Open tabs with a shortcut.'], {
      cwd: root,
      stdio: 'pipe',
    });
  }
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '--no-verify', '--allow-empty', '-m', subject);
  return root;
}

function runVerify(root, title, baseRef = 'HEAD^1') {
  const env = { ...process.env };
  delete env.VERSION_TITLE;
  if (title !== undefined) {
    env.VERSION_TITLE = title;
  }
  return spawnSync('node', ['scripts/version.mjs', 'verify', '--base-ref', baseRef], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
}

describe('verify', () => {
  it('prepends one release note while preserving the previous release', (t) => {
    const root = repositoryWithBump('minor', 'feat: tabs');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const notes = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    assert.equal(
      notes,
      `# Changelog\n\n## ${currentVersion(root)}\n\n- Open tabs with a shortcut.\n\n## ${currentVersion(repoRoot)}\n\n- Previous release.\n`,
    );
    assert.equal(runVerify(root).status, 0);
  });

  it('rejects stale, blank, duplicated or lost release notes', (t) => {
    const root = repositoryWithBump('patch', 'fix: restore tabs');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const old = `## ${currentVersion(repoRoot)}\n\n- Previous release.\n`;
    const heading = `## ${currentVersion(root)}\n\n`;
    const added = heading + '- Restore tabs.\n\n';
    for (const body of [
      old,
      heading + old,
      heading + '-   \n\n' + old,
      added + added + old,
      added,
    ]) {
      writeFileSync(join(root, 'CHANGELOG.md'), '# Changelog\n\n' + body);
      const result = runVerify(root);
      assert.equal(result.status, 1, body);
      assert.match(result.stderr, /CHANGELOG.md/);
    }
  });

  it('allows docs-only changes and an explicit release with a note', (t) => {
    const root = repositoryWithBump(null, 'docs: pairing');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    assert.equal(runVerify(root).status, 0);
    execFileSync('node', ['scripts/version.mjs', 'set', '9.0.0', 'Ship the new desktop.'], {
      cwd: root,
    });
    assert.equal(runVerify(root, 'chore(release): 9.0.0').status, 0);
  });

  it('keeps the short bump command and requires completing its new section before release', (t) => {
    const root = repositoryWithBump(null, 'docs: setup');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    execFileSync('node', ['scripts/version.mjs', 'bump', 'patch'], { cwd: root });
    const file = join(root, 'CHANGELOG.md');
    const heading = '## ' + currentVersion(root);
    const notes = readFileSync(file, 'utf8');
    assert.ok(notes.includes(heading));
    assert.equal(runVerify(root, 'fix: restore tabs').status, 1);
    writeFileSync(file, notes.replace(heading, heading + '\n\n- Restore tabs.'));
    assert.equal(runVerify(root, 'fix: restore tabs').status, 0);
  });

  it('rejects a multiline note before touching any version files', (t) => {
    const root = repositoryWithBump(null, 'docs: setup');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const before = currentVersion(root);
    const result = spawnSync('node', ['scripts/version.mjs', 'bump', 'minor', 'A\n## 1.0.0'], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.equal(currentVersion(root), before);
    assert.match(result.stderr, /single line/);
  });

  it('judges the bump by VERSION_TITLE, whatever the commit subject says', () => {
    const root = repositoryWithBump('minor', 'chore: wip');
    try {
      const accepted = runVerify(root, 'feat: tabs');
      assert.equal(accepted.status, 0, accepted.stderr);
      assert.match(accepted.stdout, /-> \d+\.\d+\.0 matches "feat: tabs"/);

      const refused = runVerify(root, 'fix: tabs');
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /version:bump patch/);
      assert.equal(refused.stdout, '');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('falls back to the head commit subject when there is no title', () => {
    const root = repositoryWithBump('patch', 'fix(browser): scroll by touch (#127)');
    try {
      assert.equal(runVerify(root).status, 0);
      assert.equal(runVerify(root, '').status, 0);
      assert.equal(runVerify(root, 'feat: tabs').status, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a feature that was merged without its bump', () => {
    const root = repositoryWithBump(null, 'feat(chat): attach files (#138)');
    try {
      const refused = runVerify(root);
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /version:bump minor/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a base ref that could be read as a git option', () => {
    const root = repositoryWithBump(null, 'docs: pairing');
    try {
      const refused = runVerify(root, 'docs: pairing', '--output=leak');
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /not a git ref/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('prints the usage and fails on an unknown command', () => {
    const result = spawnSync('node', [join(repoRoot, 'scripts/version.mjs'), 'publish'], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^usage:/);
  });
});

describe('the version files', () => {
  it('all carry the same version in this repository', () => {
    const versions = readVersions(repoRoot);
    assert.equal(versions.length, versionFiles.length);
    assert.deepEqual(
      [...new Set(versions.map((entry) => entry.version))],
      [currentVersion(repoRoot)],
    );
  });

  it('are all rewritten by a bump, and nothing else in them changes', () => {
    const root = copyOfVersionFiles();
    try {
      const before = currentVersion(root);
      writeVersion(root, '7.8.9');
      assert.equal(currentVersion(root), '7.8.9');
      for (const file of versionFiles) {
        const original = readFileSync(join(repoRoot, file.path), 'utf8');
        const written = readFileSync(join(root, file.path), 'utf8');
        assert.equal(written.split('7.8.9').join(before), original, file.path);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('report the file that drifted', () => {
    const root = copyOfVersionFiles();
    try {
      const path = join(root, 'packages/shared/src/version.ts');
      writeFileSync(path, readFileSync(path, 'utf8').replace(/'\d+\.\d+\.\d+'/, "'9.9.9'"));
      assert.throws(() => currentVersion(root), /packages\/shared\/src\/version\.ts.*9\.9\.9/s);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('leave every file alone when one of them cannot take the version', () => {
    const root = copyOfVersionFiles();
    try {
      const before = currentVersion(root);
      const path = join(root, 'crates/supervisor/Cargo.toml');
      const broken = readFileSync(path, 'utf8').replace(/^version = .*$/m, '');
      writeFileSync(path, broken);
      assert.throws(() => writeVersion(root, '7.8.9'), /crates\/supervisor\/Cargo\.toml/);
      assert.equal(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
