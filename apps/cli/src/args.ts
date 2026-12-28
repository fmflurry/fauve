import { homedir } from 'node:os';
import path from 'node:path';

export const defaultUrl = 'http://127.0.0.1:4939';
export const defaultTimeoutSeconds = 30 * 60;

export type Common = {
  readonly url: string;
  readonly tokenFile: string;
  readonly json: boolean;
};

export type Command =
  | ({
      readonly kind: 'run';
      readonly golem: string;
      readonly task: string;
      readonly wait: boolean;
      readonly timeoutSeconds: number;
    } & Common)
  | ({ readonly kind: 'follow'; readonly runId: string; readonly timeoutSeconds: number } & Common)
  | ({ readonly kind: 'golems' } & Common)
  | ({
      readonly kind: 'watch';
      readonly branch: string | null;
      readonly pr: number | null;
      readonly golem: string | null;
      readonly session: string | null;
      readonly note: string | null;
    } & Common)
  | ({ readonly kind: 'watches' } & Common)
  | { readonly kind: 'help' }
  | { readonly kind: 'version' };

export type ParseResult =
  { readonly ok: true; readonly command: Command } | { readonly ok: false; readonly error: string };

export const usage = `Usage:
  fauve run "<agent>" "<task>" [--wait] [--json] [--timeout <seconds>]
  fauve follow <run-id> [--json] [--timeout <seconds>]
  fauve agents [--json]
  fauve watch <branch | #pr> [--agent "<agent>"] [--session <id>] [--note "<text>"] [--json]
  fauve watches [--json]

Options:
  --wait               Wait for the run and print its report (exit 0 done, 1 failed)
  --json               Print one JSON object instead of text
  --timeout <seconds>  How long --wait follows the run (default 1800)
  --agent <agent>      watch: the agent told when the PR opens, fails, or merges
                       (default: the gateway's dev agent; the shipper still ships it)
  --session <id>       watch: the cloud session working on the branch, for the agent's note
  --note <text>        watch: what the branch is for, for the agent's note
  --url <url>          The loopback API (default ${defaultUrl}, env FAUVE_LOCAL_API_URL)
  --token-file <path>  The token file (default ~/.config/fauve/local-api-token,
                       env FAUVE_LOCAL_API_TOKEN_FILE)

Exit codes: 0 done, 1 the run failed, 2 refused or bad usage, 3 gateway unreachable or
--wait timed out, 130 stopped following with Ctrl-C (the run goes on).`;

function expandHome(file: string, home: string): string {
  return file === '~' ? home : file.startsWith('~/') ? path.join(home, file.slice(2)) : file;
}

export function parseArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  home: string = homedir(),
): ParseResult {
  const positional: string[] = [];
  let wait = false;
  let json = false;
  let url = env.FAUVE_LOCAL_API_URL?.trim() || defaultUrl;
  let tokenFile =
    env.FAUVE_LOCAL_API_TOKEN_FILE?.trim() ||
    path.join(home, '.config', 'fauve', 'local-api-token');
  let timeoutSeconds = defaultTimeoutSeconds;
  let timeoutGiven = false;
  let rest = false;
  let golem: string | null = null;
  let session: string | null = null;
  let note: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (rest || !arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    if (arg === '--') {
      rest = true;
      continue;
    }
    const [flag, inline] = arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg, undefined];
    const value = (): string | null => {
      if (inline !== undefined) {
        return inline;
      }
      const next = argv[index + 1];
      if (next === undefined) {
        return null;
      }
      index += 1;
      return next;
    };
    switch (flag) {
      case '--wait':
        wait = true;
        break;
      case '--json':
        json = true;
        break;
      case '--help':
        return { ok: true, command: { kind: 'help' } };
      case '--version':
        return { ok: true, command: { kind: 'version' } };
      case '--url': {
        const given = value();
        if (given === null || !/^http:\/\/[^/]/.test(given)) {
          return {
            ok: false,
            error: '--url needs an http:// address, such as http://127.0.0.1:4939',
          };
        }
        url = given;
        break;
      }
      case '--token-file': {
        const given = value();
        if (given === null || given.length === 0) {
          return { ok: false, error: '--token-file needs a path' };
        }
        tokenFile = given;
        break;
      }
      case '--agent':
      case '--golem':
      case '--session':
      case '--note': {
        const given = value();
        if (given === null || given.trim().length === 0) {
          return { ok: false, error: `${flag} needs a value` };
        }
        if (flag === '--agent' || flag === '--golem') {
          golem = given.trim();
        } else if (flag === '--session') {
          session = given.trim();
        } else {
          note = given.trim();
        }
        break;
      }
      case '--timeout': {
        const given = value();
        const seconds = given === null ? Number.NaN : Number(given);
        if (!Number.isFinite(seconds) || seconds <= 0) {
          return { ok: false, error: '--timeout needs a number of seconds above 0' };
        }
        timeoutSeconds = seconds;
        timeoutGiven = true;
        break;
      }
      default:
        return { ok: false, error: `Unknown option ${flag}` };
    }
  }
  const common: Common = {
    url: url.replace(/\/+$/, ''),
    tokenFile: expandHome(tokenFile, home),
    json,
  };
  const [name, ...args] = positional;
  switch (name) {
    case undefined:
    case 'help':
      return { ok: true, command: { kind: 'help' } };
    case 'version':
      return { ok: true, command: { kind: 'version' } };
    case 'run': {
      const [golem, task, ...extra] = args;
      if (
        golem === undefined ||
        golem.trim().length === 0 ||
        task === undefined ||
        task.trim().length === 0
      ) {
        return { ok: false, error: 'run needs an agent and a task: fauve run "<agent>" "<task>"' };
      }
      if (extra.length > 0) {
        return { ok: false, error: 'run takes one agent and one task; quote the task' };
      }
      if (timeoutGiven && !wait) {
        return { ok: false, error: '--timeout only counts with --wait' };
      }
      return { ok: true, command: { kind: 'run', golem, task, wait, timeoutSeconds, ...common } };
    }
    case 'follow': {
      const [runId, ...extra] = args;
      if (runId === undefined || extra.length > 0) {
        return { ok: false, error: 'follow needs one run id: fauve follow <run-id>' };
      }
      return { ok: true, command: { kind: 'follow', runId, timeoutSeconds, ...common } };
    }
    case 'watch': {
      const [target, ...extra] = args;
      if (target === undefined || target.trim().length === 0 || extra.length > 0) {
        return {
          ok: false,
          error: 'watch needs one branch or PR number: fauve watch <branch | #pr>',
        };
      }
      const number = /^#?(\d+)$/.exec(target.trim());
      return {
        ok: true,
        command: {
          kind: 'watch',
          branch: number === null ? target.trim() : null,
          pr: number === null ? null : Number(number[1]),
          golem,
          session,
          note,
          ...common,
        },
      };
    }
    case 'watches':
      if (args.length > 0) {
        return { ok: false, error: 'watches takes no argument' };
      }
      return { ok: true, command: { kind: 'watches', ...common } };
    case 'agents':
    case 'golems':
      if (args.length > 0) {
        return { ok: false, error: 'agents takes no argument' };
      }
      return { ok: true, command: { kind: 'golems', ...common } };
    default:
      return { ok: false, error: `Unknown command ${name}` };
  }
}
