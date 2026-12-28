import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  office365ServerName,
  type McpServer,
  type Office365SignIn as Office365SignInView,
  type Office365StoredSignInState,
} from '@fauve/shared';
import { printable } from './printable.js';

export const office365Args = [
  '--discovery',
  '--enabled-tools',
  '^(?!login$|logout$|select-account$|remove-account$)',
];

export function office365Server(): McpServer {
  return {
    name: office365ServerName,
    command: process.execPath,
    args: [
      createRequire(import.meta.url).resolve('@softeria/ms-365-mcp-server/dist/index.js'),
      ...office365Args,
    ],
    askEachTool: true,
  };
}

export interface StoredOffice365SignIn {
  state: Office365StoredSignInState;
  account: string | null;
  message: string | null;
  checkedAt: string;
}

export interface Office365SignInStore {
  readConnectorSignIn(connectorId: string): StoredOffice365SignIn | null;
  writeConnectorSignIn(connectorId: string, value: StoredOffice365SignIn): void;
  clearConnectorSignIn(connectorId: string): void;
}

export interface DeviceCode {
  verificationUrl: string;
  userCode: string;
}

export interface LoginRun {
  done: Promise<{ ok: boolean; message: string | null }>;
  stop: () => void;
}

export type StartOffice365Login = (onDeviceCode: (code: DeviceCode) => void) => LoginRun;
export type VerifyOffice365Login = () => Promise<{
  signedIn: boolean;
  account: string | null;
  message: string | null;
  failed?: boolean;
}>;
export type LogoutOffice365 = () => Promise<void>;

export interface Office365SignInManager {
  state(): Office365SignInView;
  start(): Promise<Office365SignInView>;
  verify(): Promise<Office365SignInView>;
  signOut(): Promise<Office365SignInView>;
}

export interface Office365SignInDeps {
  store: Office365SignInStore;
  startLogin?: StartOffice365Login;
  verifyLogin?: VerifyOffice365Login;
  logOut?: LogoutOffice365;
  clock?: () => Date;
  codeWaitMs?: number;
  loginTimeoutMs?: number;
  log?: (line: string) => void;
}

const deviceCodePattern = /open the page (\S+) and enter the code (\S+)/;

const deviceCodeHosts = [
  'microsoft.com',
  'microsoftonline.com',
  'login.microsoft.com',
  'login.microsoftonline.com',
  'login.live.com',
  'login.chinacloudapi.cn',
  'login.microsoftonline.us',
];

function trustedDeviceUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') {
    return false;
  }
  return deviceCodeHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

export function parseDeviceCode(output: string): DeviceCode | null {
  const match = deviceCodePattern.exec(output);
  if (match?.[1] === undefined || match[2] === undefined || !trustedDeviceUrl(match[1])) {
    return null;
  }
  return { verificationUrl: match[1], userCode: match[2].slice(0, 40) };
}

const defaultStartLogin: StartOffice365Login = (onDeviceCode) => {
  const child = spawn(process.execPath, [serverEntry(), '--login'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: childCwd(),
    env: childEnv(),
  });
  let output = '';
  let announced = false;
  const onData = (chunk: Buffer) => {
    output += chunk.toString();
    const code = parseDeviceCode(output);
    if (!announced && code !== null) {
      announced = true;
      onDeviceCode(code);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  const done = new Promise<{ ok: boolean; message: string | null }>((resolve) => {
    child.on('error', (error) => resolve({ ok: false, message: printable(error.message) }));
    child.on('exit', (code) =>
      resolve({ ok: code === 0, message: code === 0 ? null : lastLine(output) }),
    );
  });
  return {
    done,
    stop: () => {
      child.kill();
    },
  };
};

const defaultVerifyLogin: VerifyOffice365Login = async () => {
  const answer = await runOnce(['--verify-login']);
  const json = lastJson(answer.stdout);
  if (json === null) {
    return {
      signedIn: false,
      account: null,
      failed: true,
      message:
        answer.timedOut === true
          ? 'Microsoft did not answer the sign-in check in time.'
          : 'The sign-in check printed no answer.',
    };
  }
  const account = json.userData?.userPrincipalName;
  if (json.success === true) {
    return {
      signedIn: true,
      account: typeof account === 'string' && account.length > 0 ? account.slice(0, 200) : null,
      message: null,
    };
  }
  return {
    signedIn: false,
    account: null,
    message: printable(String(json.message ?? 'Not signed in.')).slice(0, 300) || 'Not signed in.',
  };
};

const defaultLogOut: LogoutOffice365 = async () => {
  const answer = await runOnce(['--logout']);
  if (answer.timedOut) {
    throw new Error('the logout timed out');
  }
  if (answer.code !== 0) {
    throw new Error('the logout process failed');
  }
};

function runOnce(
  args: string[],
  timeoutMs = 30_000,
): Promise<{ stdout: string; code: number | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [serverEntry(), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: childCwd(),
      env: childEnv(),
    });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve({ stdout, code: null, timedOut: true });
    }, timeoutMs);
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ stdout, code: null, timedOut: false });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ stdout, code, timedOut: false });
    });
  });
}

function childCwd(): string {
  return path.dirname(serverEntry());
}

function childEnv(): NodeJS.ProcessEnv {
  const keep = new Set([
    'PATH',
    'HOME',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'TZ',
    'USER',
    'LOGNAME',
    'SHELL',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'NODE_EXTRA_CA_CERTS',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'ALL_PROXY',
  ]);
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    const name = key.toUpperCase();
    if (keep.has(name) || name.startsWith('LC_') || name.startsWith('MS365_MCP_')) {
      env[key] = value;
    }
  }
  return env;
}

function serverEntry(): string {
  return createRequire(import.meta.url).resolve('@softeria/ms-365-mcp-server/dist/index.js');
}

export function lastJson(stdout: string): {
  success?: unknown;
  message?: unknown;
  userData?: { userPrincipalName?: unknown };
} | null {
  const lines = stdout.split('\n').filter((line) => line.trim().startsWith('{'));
  for (const line of lines.reverse()) {
    try {
      const value: unknown = JSON.parse(line);
      if (typeof value === 'object' && value !== null) {
        return value as { success?: unknown; message?: unknown };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function lastLine(output: string): string {
  const lines = output
    .split('\n')
    .map((line) => printable(line))
    .filter((line) => line.length > 0 && !deviceCodePattern.test(line));
  return lines.at(-1)?.slice(0, 300) ?? 'The sign-in failed.';
}

export function createOffice365SignIn(deps: Office365SignInDeps): Office365SignInManager {
  const store = deps.store;
  const startLogin = deps.startLogin ?? defaultStartLogin;
  const verifyLogin = deps.verifyLogin ?? defaultVerifyLogin;
  const logOut = deps.logOut ?? defaultLogOut;
  const clock = deps.clock ?? ((): Date => new Date());
  const codeWaitMs = deps.codeWaitMs ?? 60_000;
  const loginTimeoutMs = deps.loginTimeoutMs ?? 16 * 60_000;
  const log = deps.log ?? ((): void => undefined);

  let pending: { code: DeviceCode; startedAt: string; run: LoginRun } | null = null;
  let starting: Promise<Office365SignInView> | null = null;
  let generation = 0;
  let activeRun: LoginRun | null = null;

  const save = (value: StoredOffice365SignIn): void => {
    store.writeConnectorSignIn(office365ServerName, value);
  };

  const state = (): Office365SignInView => {
    if (pending !== null) {
      return {
        state: 'pending',
        account: null,
        verificationUrl: pending.code.verificationUrl,
        userCode: pending.code.userCode,
        message: null,
        checkedAt: pending.startedAt,
      };
    }
    const stored = store.readConnectorSignIn(office365ServerName);
    if (stored === null) {
      return {
        state: 'unknown',
        account: null,
        verificationUrl: null,
        userCode: null,
        message: null,
        checkedAt: null,
      };
    }
    return {
      state: stored.state,
      account: stored.account,
      verificationUrl: null,
      userCode: null,
      message: stored.message,
      checkedAt: stored.checkedAt,
    };
  };

  const record = (answer: {
    signedIn: boolean;
    account: string | null;
    message: string | null;
    failed?: boolean;
  }): void => {
    save({
      state: answer.failed === true ? 'failed' : answer.signedIn ? 'signed-in' : 'signed-out',
      account: answer.signedIn ? answer.account : null,
      message: answer.signedIn ? null : answer.message,
      checkedAt: clock().toISOString(),
    });
  };

  const verify = async (): Promise<Office365SignInView> => {
    if (starting !== null || pending !== null) {
      return state();
    }
    const mine = generation;
    const answer = await verifyLogin();
    if (mine !== generation) {
      return state();
    }
    record(answer);
    return state();
  };

  const start = async (): Promise<Office365SignInView> => {
    if (pending !== null) {
      return state();
    }
    if (starting !== null) {
      return starting;
    }
    starting = beginStart();
    try {
      return await starting;
    } finally {
      starting = null;
    }
  };

  const beginStart = async (): Promise<Office365SignInView> => {
    const mine = ++generation;
    const startedAt = clock().toISOString();
    let resolveCode: (code: DeviceCode | null) => void = () => undefined;
    const codeAnswer = new Promise<DeviceCode | null>((resolve) => {
      resolveCode = resolve;
    });
    let session: { code: DeviceCode; startedAt: string; run: LoginRun } | null = null;
    const run = startLogin((code) => {
      resolveCode(code);
    });
    activeRun = run;
    const hardStop = setTimeout(() => {
      run.stop();
    }, loginTimeoutMs);
    const finished = run.done
      .then(async (outcome) => {
        clearTimeout(hardStop);
        resolveCode(null);
        if (activeRun === run) {
          activeRun = null;
        }
        if (session !== null && pending === session) {
          pending = null;
        }
        if (mine !== generation) {
          return;
        }
        if (outcome.ok) {
          const answer = await verifyLogin();
          if (mine !== generation) {
            return;
          }
          record(answer);
        } else {
          save({
            state: 'failed',
            account: null,
            message: outcome.message ?? 'The sign-in failed; try again.',
            checkedAt: clock().toISOString(),
          });
        }
        log(`office365: sign-in ${outcome.ok ? 'finished' : 'failed'}`);
      })
      .catch((error: unknown) => {
        log(
          `office365: sign-in check failed: ${printable(
            error instanceof Error ? error.message : String(error),
          )}`,
        );
      });
    const codeTimer = setTimeout(() => {
      resolveCode(null);
    }, codeWaitMs);
    const code = await codeAnswer;
    clearTimeout(codeTimer);
    if (code === null) {
      run.stop();
      await finished;
      return state();
    }
    session = { code, startedAt, run };
    pending = session;
    void finished;
    return state();
  };

  const signOut = async (): Promise<Office365SignInView> => {
    generation += 1;
    activeRun?.stop();
    activeRun = null;
    if (pending !== null) {
      pending.run.stop();
      pending = null;
    }
    let failure: string | null = null;
    try {
      await logOut();
    } catch (error) {
      failure = printable(error instanceof Error ? error.message : String(error)).slice(0, 200);
      log(`office365: sign-out failed: ${failure}`);
    }
    if (failure !== null) {
      save({
        state: 'failed',
        account: null,
        message: `The sign-out did not work (${failure}); the account may still be signed in.`,
        checkedAt: clock().toISOString(),
      });
      return state();
    }
    store.clearConnectorSignIn(office365ServerName);
    save({
      state: 'signed-out',
      account: null,
      message: null,
      checkedAt: clock().toISOString(),
    });
    return state();
  };

  return { state, start, verify, signOut };
}
