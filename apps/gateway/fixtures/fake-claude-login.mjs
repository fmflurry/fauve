import { writeFileSync } from 'node:fs';

if (process.env.FAKE_LOGIN_RECORD !== undefined) {
  writeFileSync(
    process.env.FAKE_LOGIN_RECORD,
    JSON.stringify({
      args: process.argv.slice(2),
      browser: process.env.BROWSER ?? null,
      user: process.env.USER ?? null,
    }),
  );
}

if (process.argv.includes('status')) {
  const status = process.env.FAKE_STATUS ?? 'in';
  if (status === 'broken') {
    process.stdout.write('not json\n');
    process.exit(2);
  }
  if (status === 'hang') {
    setInterval(() => undefined, 1_000);
    await new Promise(() => undefined);
  }
  const loggedIn = status === 'in' || status === 'expired';
  const day = 24 * 3600 * 1000;
  const answer = {
    loggedIn,
    authMethod: loggedIn ? 'claude.ai' : 'none',
    ...(loggedIn
      ? {
          loginExpiresAt: new Date(Date.now() + (status === 'expired' ? -day : day)).toISOString(),
        }
      : {}),
  };
  process.stdout.write(`${JSON.stringify(answer, null, 2)}\n`);
  process.exit(loggedIn ? 0 : 1);
}

const mode = process.env.FAKE_LOGIN_MODE ?? 'normal';
const page =
  mode === 'foreign'
    ? 'https://login.example.com/authorize?code=true'
    : 'https://claude.com/cai/oauth/authorize?code=true&client_id=test&state=abc';
if (mode === 'silent') {
  setInterval(() => undefined, 1_000);
} else {
  process.stdout.write('Opening browser to sign in…\n');
  process.stdout.write(`If the browser didn't open, visit: ${page}\n`);
  process.stdout.write('Paste code here if prompted > ');
  if (mode === 'self') {
    setTimeout(() => process.exit(0), 50);
  } else {
    let input = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      input += chunk;
      if (!input.includes('\n')) {
        return;
      }
      const code = input.trim();
      if (mode === 'slow') {
        setTimeout(() => process.exit(0), 5_000);
        return;
      }
      if (code === 'good-code#abc') {
        process.stdout.write('Login successful.\n');
        process.exit(0);
      }
      const shown = mode === 'head' ? code.split('#')[0] : code;
      process.stdout.write(
        `Login failed: That code wasn't accepted (${shown}). Sign in again to get a new code.\n`,
      );
      process.exit(1);
    });
  }
}
