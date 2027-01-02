import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CoderSnapshot } from '@fauve/shared';
import { bundledHarness, coderGuidance } from './coder-harness.js';

function configuredSource() {
  const name = process.env.FAUVE_HARNESS_REPO?.trim();
  return name && /^[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(name) ? name : undefined;
}
const commitPattern = /^[a-f0-9]{40}$/;
const versionPattern = /^\d{1,8}\.\d{1,8}\.\d{1,8}$/;
const harnessName = (name: unknown) => name === 'fmflurry-harness' || name === 'fauve-harness';
type Release = Omit<typeof bundledHarness, 'commit'> & { commit: string };
type Status = NonNullable<CoderSnapshot['harnessUpdate']>;
type Edition = Omit<Release, 'commit'> & {
  source: Status['source'];
  commit?: string;
  guidance?: string;
};

function validRelease(value: unknown): value is Release {
  if (!value || typeof value !== 'object') return false;
  const { commit, version, review, verification } = value as Release;
  return (
    typeof commit === 'string' &&
    commitPattern.test(commit) &&
    typeof version === 'string' &&
    versionPattern.test(version) &&
    typeof review === 'string' &&
    review.includes('interfectio-commentarum') &&
    typeof verification === 'string' &&
    /^name: verification-gate$/m.test(verification) &&
    /^# Verification$/m.test(verification) &&
    review.length + verification.length <= 63000 &&
    !(review + verification).includes('\0')
  );
}

async function download(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, redirect: 'error' });
  if (!response.ok || !response.body) throw Error('Harness download failed');
  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 128_000) {
      await reader.cancel();
      throw Error('Harness file too large');
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).trim();
}

async function latestRelease(repository: string): Promise<Release> {
  const signal = AbortSignal.timeout(15000);
  const ref = await download(
    'https://api.github.com/repos/' + repository + '/git/ref/heads/master',
    signal,
  );
  const commit = JSON.parse(ref).object?.sha;
  if (typeof commit !== 'string' || !commitPattern.test(commit)) throw Error('Invalid revision');
  const raw = 'https://raw.githubusercontent.com/' + repository + '/' + commit + '/';
  const [config, review, verification] = await Promise.all([
    download(raw + 'scripts/cursor-plugin/config.json', signal),
    download(raw + 'scripts/codex/interfectio-commentarum.md', signal),
    download(raw + 'skills/verification-gate/SKILL.md', signal),
  ]);
  const { name, version } = JSON.parse(config);
  const release = { version, commit, review, verification };
  if (!harnessName(name) || !validRelease(release)) throw Error('Invalid Harness Manifesto');
  return release;
}

export class HarnessUpdates {
  private installed?: Release;
  private latest?: Release;
  private checking = false;
  private failed = false;
  private checkedAt?: string;
  private timer?: NodeJS.Timeout;
  private settings: { bundled: boolean; useHarness?: boolean; autoUpdateHarness: boolean };

  constructor(
    private folder: string,
    private custom: boolean,
    saved: unknown,
    private write: (settings: object) => void,
  ) {
    const s = saved && typeof saved === 'object' ? saved : {};
    this.settings = {
      bundled: 'bundled' in s && s.bundled === true,
      useHarness: 'useHarness' in s && typeof s.useHarness === 'boolean' ? s.useHarness : undefined,
      autoUpdateHarness: !('autoUpdateHarness' in s && s.autoUpdateHarness === false),
    };
    if ('installed' in s && validRelease(s.installed)) this.installed = s.installed;
  }

  hasWork(): boolean {
    return this.checking;
  }

  get enabled() {
    return this.settings.useHarness ?? this.custom;
  }

  get persisted() {
    return { ...this.settings, installed: this.installed };
  }

  get revision() {
    return [
      this.enabled,
      this.settings.autoUpdateHarness,
      this.settings.bundled,
      this.installed?.commit,
    ];
  }

  private current(): Edition | undefined {
    if (this.managed && this.installed) return { ...this.installed, source: 'github' };
    if (this.settings.bundled) return { ...bundledHarness, source: 'bundled' };
    try {
      const text = (file: string) => readFileSync(path.join(this.folder, file), 'utf8').trim();
      const { name, version } = JSON.parse(text('plugin.json'));
      const guidance = text('guidance.md');
      const review = text('library/codex-comments.md');
      const verification = text('library/skills/verification-gate/SKILL.md');
      if (
        harnessName(name) &&
        typeof version === 'string' &&
        versionPattern.test(version) &&
        guidance &&
        verification &&
        review.includes('interfectio-commentarum') &&
        guidance.length + review.length + verification.length <= 63500
      )
        return {
          version,
          guidance,
          review,
          verification,
          source: this.custom ? 'custom' : 'local',
        };
    } catch {
      return undefined;
    }
  }

  guidance() {
    const edition = this.current();
    if (!edition) return null;
    return [
      'Harness Manifesto ' + edition.version,
      edition.guidance ?? coderGuidance,
      edition.review,
      edition.verification,
      'Apply this workflow in the requested project.',
    ].join('\n');
  }

  status(): Status {
    const current = this.current();
    const latest = this.latest;
    const available =
      latest &&
      current &&
      (latest.version !== current.version ||
        latest.review !== current.review ||
        latest.verification !== current.verification);
    return {
      version: current?.version,
      source: this.managed ? current?.source : 'custom',
      commit: current?.commit,
      auto: this.settings.autoUpdateHarness,
      checking: this.checking,
      failed: this.failed,
      checkedAt: this.checkedAt,
      available: available ? { version: latest.version, commit: latest.commit } : undefined,
    };
  }

  enable(useHarness: boolean) {
    this.save({
      ...this.settings,
      useHarness,
      bundled: this.settings.bundled || (useHarness && !this.current()),
    });
    if (this.timer) void this.checkAutomatically();
  }

  private save(settings: typeof this.settings, installed = this.installed) {
    this.write({ ...settings, installed });
    this.settings = settings;
    this.installed = installed;
  }

  private get managed() {
    return !this.custom || this.settings.bundled;
  }

  change({
    autoUpdateHarness: auto,
    installHarness: commit,
  }: {
    autoUpdateHarness?: boolean;
    installHarness?: string;
  }) {
    if (!this.managed) return 'This Harness Manifesto is managed by the gateway operator.';
    if (auto !== undefined) {
      this.save({ ...this.settings, autoUpdateHarness: auto });
      if (this.timer) void this.checkAutomatically();
    } else if (commit) {
      if (this.checking || this.status().available?.commit !== commit)
        return 'Check for updates again before installing.';
      this.save(this.settings, this.latest);
    } else {
      void this.check(false);
    }
    return null;
  }

  start() {
    this.timer = setInterval(() => void this.checkAutomatically(), 6 * 3600000);
    this.timer.unref();
    void this.checkAutomatically();
    return () => {
      clearInterval(this.timer);
      this.timer = undefined;
    };
  }

  checkAutomatically() {
    if (this.enabled && this.settings.autoUpdateHarness) return this.check(true);
  }

  private async check(automatic: boolean) {
    const repository = configuredSource();
    if (!repository || this.checking || !this.managed || !this.current()) return;
    this.checking = true;
    this.failed = false;
    try {
      const release = await latestRelease(repository);
      const current = this.current();
      if (!current || release.version.localeCompare(current.version, 'en', { numeric: true }) < 0)
        throw Error('Cannot downgrade Harness Manifesto');
      this.latest = release;
      this.checkedAt = new Date().toISOString();
      const status = this.status();
      if (automatic && this.enabled && status.auto && status.available)
        this.save(this.settings, this.latest);
    } catch {
      this.failed = true;
      this.latest = undefined;
    } finally {
      this.checking = false;
    }
  }
}
