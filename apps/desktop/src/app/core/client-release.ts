import { compareVersions, fauveVersion } from '@fauve/shared/version';

// The standalone workflow publishes all three installers and their checksums
// together, on a separate channel from the signed desktop updater.
const files = [
  'Fauve-Client-macos-universal.zip',
  'Fauve-Client-windows-x64.exe',
  'Fauve-Client-linux-x64.AppImage',
  'SHA256SUMS',
];

export async function newerClientRelease(): Promise<string> {
  const response = await fetch(
    'https://api.github.com/repos/fmflurry/fauve/releases?per_page=100',
    {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error('Client release lookup failed');
  const releases: unknown = await response.json();
  if (!Array.isArray(releases)) throw new Error('Invalid release list');

  let latest = '';
  for (const release of releases) {
    if (release?.draft !== false || release.prerelease !== false) continue;
    const version = /^client-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
    if (!version || !Array.isArray(release.assets)) continue;
    const names = new Set(release.assets.map((asset: { name?: string }) => asset?.name));
    if (!files.every((file) => names.has(file))) continue;
    if (!latest || compareVersions(version, latest) > 0) latest = version;
  }
  if (!latest) throw new Error('No standalone client release found');
  return compareVersions(latest, fauveVersion) > 0 ? latest : '';
}
