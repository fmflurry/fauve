import { stripVTControlCharacters } from 'node:util';
import type { CommandResult } from './host-update.js';
import { printable } from './printable.js';

export type UpdateFailure = {
  error: string;
  recovery: string;
  detail: string;
};

export function updateFailure(command: string, result: CommandResult): UpdateFailure {
  const output = stripVTControlCharacters(`${result.stderr}\n${result.stdout}`);
  const detail = [command, result.code].filter(Boolean).join(' · ');
  function failure(error: string, recovery: string, diagnostic?: string): UpdateFailure {
    return { error, recovery, detail: diagnostic ? `${detail} · ${diagnostic}` : detail };
  }

  if (result.code === 'ENOENT') {
    const tool = command.split(' ')[0];
    return failure(
      `The server couldn’t find ${tool}.`,
      `Install ${tool} on the computer running Fauve and make it available to the gateway service. Then try again.`,
    );
  }
  if (result.code === 'timeout') {
    return failure(
      'This step took too long.',
      'Check the server’s connection and try again when it’s less busy.',
    );
  }
  if (/ENOSPC|no space left on device/i.test(output)) {
    return failure(
      'The server is out of disk space.',
      'Free up space on the computer running Fauve, then try again.',
    );
  }
  if (/ERR_PNPM_OUTDATED_LOCKFILE|ERR_PNPM_LOCKFILE_CONFIG_MISMATCH/.test(output)) {
    return failure(
      'The downloaded dependency list doesn’t match the project.',
      'Ask the server owner to check the lockfile in the latest release. Retry after it has been corrected.',
    );
  }
  if (
    /authentication failed|permission denied \(publickey|could not read username|repository not found|could not read from remote repository/i.test(
      output,
    )
  ) {
    return failure(
      'The server couldn’t access the update repository.',
      'On the server, restore Git access for the account running Fauve. Check that git fetch origin master succeeds, then try again.',
    );
  }
  if (
    /could not resolve host|ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|failed to connect|connection timed out/i.test(
      output,
    )
  ) {
    return failure(
      'The server couldn’t reach the download site.',
      'Check the internet connection on the computer running Fauve, then try again.',
    );
  }
  if (/untracked working tree files would be overwritten/i.test(output)) {
    return failure(
      'Updating would overwrite untracked working tree files.',
      'Back up and move the conflicting files out of the server’s Fauve folder, then try again.',
    );
  }
  if (/not possible to fast-forward|diverging branches/i.test(output)) {
    return failure(
      'The server has local commits that conflict with this update.',
      'Ask the server owner to reconcile the local master branch with origin/master, then try again.',
    );
  }
  if (/EACCES|permission denied/i.test(output) || result.code === 'EACCES') {
    return failure(
      'The gateway was denied permission.',
      'Check that the account running Fauve can run the command and write to the installation folder, then try again.',
    );
  }
  if (/service_not_found/.test(output)) {
    return failure(
      'The new build is ready, but this gateway isn’t running as a recognized service.',
      'Restart Fauve on the server using the same method you used to start it. Then check the server version in Settings.',
    );
  }
  if (/dist_older_than_head/.test(output)) {
    return failure(
      'The gateway build doesn’t match the downloaded update.',
      'Wait for any other updates to finish, then try again.',
    );
  }
  const missing = /(?:cannot find module|could not resolve) ["']([@a-z0-9._/-]{1,100})["']/i.exec(
    output,
  );
  if (missing) {
    return failure(
      `The build couldn’t find “${missing[1]}”.`,
      'Try again to reinstall dependencies. If it still fails, ask the server owner to check the missing package.',
    );
  }
  const diagnostic = output
    .split(/\r?\n/)
    .find(
      (line) =>
        /\[error\]|\berror TS\d+|^fatal:|^error:|ERR_PNPM_|Error: |refusing to restart/i.test(
          line,
        ) && !/ERR_PNPM_RECURSIVE|ELIFECYCLE|exit status/i.test(line),
    );
  const reason =
    diagnostic &&
    !/token|password|secret|authorization|bearer|api[-_]?key|:\/\/|\S+@\S+:/i.test(diagnostic)
      ? printable(diagnostic.slice(0, 320))
      : undefined;
  const summary = command.startsWith('pnpm --filter')
    ? 'The build failed before the gateway could restart.'
    : command.startsWith('pnpm install')
      ? 'The server couldn’t install the packages needed to build Fauve.'
      : command.startsWith('bash')
        ? 'The gateway was built, but the restart couldn’t be scheduled.'
        : 'Git couldn’t prepare the server’s copy of Fauve.';
  return failure(
    summary,
    'Try again. If it fails again, share the update details with the person who manages this server.',
    reason,
  );
}
