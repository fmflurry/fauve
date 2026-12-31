import { isPullRequestRepo } from '@fauve/shared';
import { runGh, snapshotFromGh, type PrSource, type RunGh } from './pr-watch.js';

export type BoardSource = (repo: string) => Pick<PrSource, 'get'>;

type Account = { login: string; state: string; active: boolean };

export function ghBoardSource(
  repo: string,
  gh = runGh(),
  env = process.env,
  scoped: (token: string) => RunGh = (token) => runGh('gh', token),
): Pick<PrSource, 'get'> {
  return {
    async get(number) {
      if (!isPullRequestRepo(repo)) return null;
      const view = [
        'pr',
        'view',
        String(number),
        '--repo',
        repo,
        '--json',
        'number,state,mergedAt',
      ];
      const read = async (command: RunGh) => snapshotFromGh(JSON.parse(await command(view)));
      try {
        return await read(gh);
      } catch (error) {
        if (
          env.GH_TOKEN ||
          env.GITHUB_TOKEN ||
          (env.GH_HOST && env.GH_HOST !== 'github.com') ||
          !(error instanceof Error && error.message.includes('Could not resolve to a Repository'))
        )
          throw error;

        // Only this read may use another signed-in account. Never switch gh or give a merge command its token.
        const status = await gh(['auth', 'status', '--hostname', 'github.com', '--json', 'hosts']);
        const { hosts } = JSON.parse(status) as { hosts: Record<string, Account[]> };
        for (const account of hosts['github.com'] ?? []) {
          if (account.active || account.state !== 'success') continue;
          const token = await gh([
            'auth',
            'token',
            '--hostname',
            'github.com',
            '--user',
            account.login,
          ]).catch(() => '');
          if (!token.trim()) continue;
          const pr = await read(scoped(token.trim())).catch(() => null);
          if (pr) return pr;
        }
        return null;
      }
    },
  };
}
