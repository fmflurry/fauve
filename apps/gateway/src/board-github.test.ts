import { expect, it, vi } from 'vitest';
import { ghBoardSource } from './board-github.js';

const denied = new Error('GraphQL: Could not resolve to a Repository');
it('uses another signed-in account only for read-only GitHub.com status checks', async () => {
  const view = vi
    .fn()
    .mockRejectedValueOnce(denied)
    .mockResolvedValueOnce(
      JSON.stringify({
        hosts: {
          'github.com': [
            { login: 'owner', state: 'success', active: true },
            { login: 'work', state: 'success', active: false },
          ],
        },
      }),
    )
    .mockResolvedValueOnce('scoped\n');
  const alternate = vi.fn(async () => '{"number":17,"state":"MERGED"}');
  const scoped = vi.fn(() => alternate);
  const source = ghBoardSource('team/private', view, {}, scoped);
  expect(await source.get(17)).toMatchObject({ number: 17, state: 'merged' });
  expect(view.mock.calls[2]![0]).toEqual([
    'auth',
    'token',
    '--hostname',
    'github.com',
    '--user',
    'work',
  ]);
  expect(scoped).toHaveBeenCalledWith('scoped');
  expect(alternate).toHaveBeenCalledWith([
    'pr',
    'view',
    '17',
    '--repo',
    'team/private',
    '--json',
    'number,state,mergedAt',
  ]);
});

it.each([{ GH_TOKEN: 'set' }, { GITHUB_TOKEN: 'set' }, { GH_HOST: 'enterprise.example' }])(
  'respects explicit credentials and hosts',
  async (env) => {
    const gh = vi.fn().mockRejectedValue(denied);
    await expect(ghBoardSource('team/private', gh, env).get(1)).rejects.toThrow();
    expect(gh).toHaveBeenCalledOnce();
  },
);

it('does not ask for credentials for an invalid repository or a transient error', async () => {
  const gh = vi.fn().mockRejectedValue(new Error('timeout'));
  expect(await ghBoardSource('../other', gh, {}).get(1)).toBeNull();
  await expect(ghBoardSource('team/private', gh, {}).get(1)).rejects.toThrow('timeout');
  expect(gh).toHaveBeenCalledOnce();
});
