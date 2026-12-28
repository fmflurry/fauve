import type { AgentSummary } from '@fauve/shared';
import { agentRows, compareSemver, installProgress } from '@/modules/bots/core/rules/agent-rows';

const agent = (id: string, installed: boolean, installHint: string | null = `npm i -g ${id}`) =>
  ({ id, label: id.toUpperCase(), installed, installHint }) satisfies AgentSummary;

describe('agentRows', () => {
  it('lists packaged agents, installed first, and leaves out one with no package', () => {
    const rows = agentRows(
      [agent('later', false), agent('claude', true), agent('custom', true, null)],
      [],
    );
    expect(rows.map((row) => [row.id, row.state, row.hint])).toEqual([
      ['claude', 'unknown', 'npm i -g claude'],
      ['later', 'missing', 'npm i -g later'],
    ]);
  });

  it('is checking while the versions are read, then current, outdated, or unknown', () => {
    const agents = [agent('a', true), agent('b', true), agent('c', true), agent('d', true)];
    expect(agentRows(agents, null).map((row) => row.state)).toEqual([
      'checking',
      'checking',
      'checking',
      'checking',
    ]);
    const rows = agentRows(agents, [
      { id: 'a', version: '2.3.0', latest: '2.3.0' },
      { id: 'b', version: '2.2.7', latest: '2.3.0' },
      { id: 'c', version: null, latest: '2.3.0' },
      { id: 'd', version: '2.4.0', latest: '2.3.0' },
    ]);
    expect(rows.map((row) => [row.id, row.state, row.version, row.latest])).toEqual([
      ['a', 'current', '2.3.0', '2.3.0'],
      ['b', 'outdated', '2.2.7', '2.3.0'],
      ['c', 'unknown', null, '2.3.0'],
      ['d', 'current', '2.4.0', '2.3.0'],
    ]);
  });
  it('offers Install for a uv tool, as for an npm package', () => {
    const vibe = {
      ...agent('vibe', false, 'uv tool install --python 3.14 mistral-vibe'),
      installable: true,
      installMethod: 'uv-tool',
    } satisfies AgentSummary;
    expect(agentRows([vibe], [])).toEqual([
      {
        id: 'vibe',
        label: 'VIBE',
        hint: 'uv tool install --python 3.14 mistral-vibe',
        installable: true,
        method: 'uv-tool',
        state: 'missing',
        version: null,
        latest: null,
      },
    ]);
    expect(agentRows([agent('claude', true)], [])[0]).toMatchObject({
      installable: true,
      method: null,
    });
    expect(agentRows([{ ...vibe, installable: false }], [])[0]?.installable).toBe(false);
  });

  it('says how the install runs while it does', () => {
    expect(installProgress('Mistral Vibe', 'uv-tool', 'install')).toBe(
      'Installing Mistral Vibe on the host with uv (uv itself first, if the host has none). This can take a few minutes.',
    );
    expect(installProgress('Codex', 'npm', 'update')).toBe('Updating Codex on the host with npm…');
    expect(installProgress('Codex', null, 'install')).toBe('Installing Codex on the host…');
  });
});

describe('compareSemver', () => {
  it.each([
    ['1.10.0', '1.9.9', 1],
    ['0.101.0', '0.108.0', -1],
    ['2.3.0', '2.3.0', 0],
    ['2.3.0', '2.3.0-beta.1', 1],
    ['2.3.0-beta.2', '2.3.0-beta.10', -1],
    ['2.3.0-alpha', '2.3.0-beta', -1],
    ['2.3.0+build.5', '2.3.0', 0],
  ])('orders %s against %s as %i', (a, b, expected) => {
    expect(compareSemver(a, b)).toBe(expected);
  });
});
