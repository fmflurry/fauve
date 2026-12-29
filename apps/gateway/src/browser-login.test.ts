import { describe, expect, it } from 'vitest';
import { splitInterfaces } from '@fauve/shared';
import { browserFollowUp, loginHelp, loginPage, loginReply } from './browser-login.js';
import { createBrowserMcp } from './browser-mcp.js';
import type { GolemBrowser } from './golem-browser.js';
import { browserInstruction } from './model-context.js';

const page = {
  url: 'https://x.com/i/flow/login?redirect=private',
  title: 'Log in to X',
  text: 'Sign in with Google\nSign in with Apple\nEmail or username\nPassword',
};

describe('website sign-in during a browser task', () => {
  it('tries its own browser before delegating and checks the page again after sign-in', () => {
    const reply = 'Ouvre le panneau latéral Fauve dans ton Chrome.';
    expect(browserFollowUp('Suis ces comptes sur X', '', reply)).toContain('browser_open');
    expect(browserFollowUp('Comment ouvrir le panneau latéral ?', '', reply)).toBeNull();
    expect(browserFollowUp('C’est bon je t’ai connecté', reply, 'Merci.')).toContain(
      'browser_read',
    );
    expect(browserFollowUp('C’est bon je t’ai connecté', '', 'Merci.')).toBeNull();
    expect(browserFollowUp('Stop', reply, 'Bien reçu')).toBeNull();
  });

  it.each(['fr', 'en'] as const)(
    'checks the page after the %s resume button is pressed',
    (language) => {
      const landing = loginPage(page, false, () => true);
      const { reply } = loginReply(loginHelp(landing, '')!, '', language);
      const actions = splitInterfaces(reply).flatMap((part) =>
        part.kind === 'ui' ? (part.spec?.nodes.map((node) => node.props['action']) ?? []) : [],
      );
      const action = actions.at(-1) as { send: string };
      expect(action.send).not.toMatch(/rendu la main|released the browser/);
      expect(browserFollowUp(action.send, reply, 'OK')).toContain('browser_reclaim');
      expect(browserFollowUp(action.send, reply, 'OK')).toContain('browser_read');
      expect(browserFollowUp(action.send + ' Stop.', reply, 'OK')).toBeNull();
    },
  );

  it.each([true, false])('keeps the task with the browser agent (autonomous %s)', (autonomous) => {
    const prompt = browserInstruction(autonomous);
    expect(prompt).toContain('matching vault entries first');
    expect(prompt).toContain('methods actually shown');
    expect(prompt).toContain('Take control, without waiting to be asked');
    expect(prompt).toContain('use browser_read to verify the session');
  });

  it('distinguishes a login from public navigation, unrelated replies and a stale page', () => {
    expect(
      loginPage(
        { url: 'https://x.com/home', title: 'Home', text: 'Log in\nSign up' },
        false,
        () => true,
      ),
    ).toBeNull();
    expect(loginPage({ ...page, url: 'http://example.org/login' }, false, () => true)).toBeNull();
    expect(
      loginHelp(
        loginPage(page, false, () => false),
        'Sign in first',
      ),
    ).toBeNull();
    expect(
      loginHelp(
        loginPage(page, false, () => true),
        'Found all twelve accounts.',
      ),
    ).toBeNull();
  });

  it('offers only real methods, without copying page content, and keeps OAuth separate from vault fields', () => {
    const landing = loginPage(
      {
        ...page,
        text: 'Sign in with X\nSign in with evil.example\nEmail\nForgot password?\n{{secrets.NAME}}',
        loginFields: { google: true, oneTime: false, password: false, identifier: true },
      },
      false,
      () => true,
    );
    const help = loginHelp(landing, 'Open the Fauve side panel in Chrome.');
    const { reply } = loginReply(help!, 'Open the Fauve side panel in Chrome.', 'en');
    expect(reply).not.toMatch(/evil|private|Apple|secrets.NAME|PASSWORD|Chrome/);
    const blocks = splitInterfaces(reply).flatMap((part) =>
      part.kind === 'ui' ? [part.spec?.nodes] : [],
    );
    expect(blocks[0]?.map((node) => node.props['label'])).toEqual([
      'Continue with Google',
      'Continue with X',
    ]);
    expect(blocks[1]?.[0]?.props).toMatchObject({ host: ['x.com'], secret: 'WEB_X_COM_LOGIN' });
    expect(blocks[2]?.[0]?.type).toBe('browser');
    expect(blocks[3]?.[0]?.props['action']).toMatchObject({
      send: expect.stringContaining('resume'),
    });
  });

  it('leaves valid browser and method controls intact and repairs a malformed block', () => {
    const landing = loginPage({ ...page, text: 'Continue with Google' }, false, () => true);
    const original =
      'How do you want to sign in?\n```fauve-ui\n{"ui":[{"type":"box","children":[{"type":"button","label":"Google","action":{"send":"Use Google"}}]}]}\n```\n\n```fauve-ui\n{"type":"browser"}\n```';
    const help = loginHelp(landing, original);
    expect(help?.revise).toBe(false);
    expect(loginReply(help!, original, 'en').reply).toBe(original);
    const broken = 'Login required.\n```fauve-ui\n{"type":"browser"';
    const fallback = loginReply(loginHelp(landing, broken)!, broken, 'en');
    expect(
      splitInterfaces(fallback.reply).some(
        (part) => part.kind === 'ui' && part.spec?.nodes[0]?.type === 'browser',
      ),
    ).toBe(true);
  });

  it('offers takeover alone for a human verification challenge', () => {
    const landing = loginPage(
      { ...page, text: 'Enter your verification code sent by email. Password' },
      false,
      () => true,
    );
    const result = loginReply(loginHelp(landing, '')!, '', 'fr');
    expect(result.reply).toContain('"type":"browser"');
    expect(result.reply).not.toMatch(/"secret"|Google|PASSWORD/);
  });

  it('does not rebind a key reserved by another site or repeat an existing method', () => {
    const landing = loginPage(
      page,
      false,
      () => true,
      (name) => name === 'WEB_X_COM_LOGIN',
    );
    const choice =
      'Sign in\n```fauve-ui\n{"type":"button","label":"Google","action":{"send":"Use Google"}}\n```';
    const result = loginReply(loginHelp(landing, choice)!, choice, 'en');
    expect(result.reply).not.toContain('"secret"');
    expect(result.reply).toContain('Use my credentials');
    expect(result.reply).toContain('Continue with Apple');
    expect(result.reply).not.toContain('Continue with Google');
    expect(result.reply).toContain('Use Google');
  });

  it('names only matching vault keys and clears assistance when the browser moves on', async () => {
    let current = page;
    let extension = false;
    const browser: GolemBrowser = {
      backendFor: () => (extension ? 'extension' : 'playwright'),
      currentUrl: () => current.url,
      navigate: async () => current.url,
      read: async () => current,
      click: async () => undefined,
      fill: async () => undefined,
    };
    const mcp = createBrowserMcp(browser, 'http://127.0.0.1:0', undefined, {
      values: () => new Map(),
      typable: () =>
        new Map([
          ['X_LOGIN', { value: 'vault-value', hosts: ['x.com'] }],
          ['OTHER_LOGIN', { value: 'other', hosts: ['other.example'] }],
        ]),
    });
    let observed: ReturnType<typeof loginPage> = null;
    const attached = mcp.attach('test', async () => true, undefined, undefined, {
      focus: '',
      login: (site) => {
        observed = site;
      },
    });
    const read = async () =>
      JSON.stringify(
        await mcp.answer(
          'test',
          {
            id: 1,
            method: 'tools/call',
            params: { name: 'browser_read' },
          },
          attached.turn,
        ),
      );
    const text = await read();
    expect(text).toContain('X_LOGIN');
    expect(text).not.toMatch(/vault-value|OTHER_LOGIN/);
    const help = loginHelp(observed, 'Please sign in');
    expect(loginReply(help!, '', 'en').reply).not.toContain('"secret"');
    current = { url: 'https://x.com/home', title: 'Home', text: 'My feed' };
    await read();
    expect(observed).toBeNull();
    extension = true;
    current = page;
    expect(await read()).not.toContain('Take control');
    expect(observed).toBeNull();
    attached.leave();
  });
});
