import { isUiSecretName, secretHost, splitInterfaces, type UiNode } from '@fauve/shared';
import type { StatusLanguage } from './activity-status.js';
import type { GolemPageRead } from './golem-browser.js';

export const loginInstruction = `For a web action, try browser_open yourself even if the owner's Chrome extension is disconnected. If sign-in blocks the task, stay in your Fauve browser. Inspect the actual page and try the existing session and matching vault entries first. Never send the owner to Chrome or the side panel to finish a task you can do here. If a choice remains, ask now with fauve-ui send buttons for the methods actually shown (e.g. Google, X or password). Never choose an identity for the owner. For missing credentials use host-bound secret inputs. Also send a separate fauve-ui block containing {"type":"browser"} for Take control, without waiting to be asked. For a CAPTCHA, passkey or other human-only step, offer that component immediately. Include a send button to resume when the owner is done. Keep the page open and wait. If the owner asks to resume during manual control, call browser_reclaim and wait for approval first. After the owner reports signing in, use browser_read to verify the session, resume the original task without repeating completed actions and report the result.`;

export type LoginPage = {
  host: string;
  providers: string[];
  identifier: boolean;
  password: boolean;
  vault: boolean;
  current: () => boolean;
};

function fieldPrefix(host: string) {
  return 'WEB_' + host.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

// Use the settled page, never the requested URL or an isolated "Log in" link.
// Only a validated host and a fixed set of choices can reach generated controls.
export function loginPage(
  page: GolemPageRead,
  vault: boolean,
  current: () => boolean,
  reserved?: (name: string) => boolean,
): LoginPage | null {
  const url = URL.parse(page.url);
  const host = secretHost(url?.hostname);
  if (!host || url?.protocol !== 'https:') return null;
  const text = page.text.slice(0, 6000).replace(/\s+/g, ' ');
  const fields = page.loginFields;
  const challenge =
    fields?.oneTime ||
    /^(?:captcha|security check|vérification de sécurité)\b/i.test(page.title) ||
    /\b(?:verify (?:that )?you are human|prove you.re human|vérifiez que vous êtes humain|confirmez que vous êtes humain|enter (?:the |your )?verification code|saisissez (?:le |votre )?code de vérification)\b/i.test(
      text,
    );
  const providers = ['Google', 'Apple', 'Microsoft', 'GitHub', 'Facebook', 'X'].filter(
    (name) =>
      (name === 'Google' && fields?.google) ||
      new RegExp(
        `(?:sign in|log in|continue|se connecter|connexion|continuer) (?:with|avec) ${name}\\b`,
        'i',
      ).test(text),
  );
  const password = fields?.password ?? /\b(?:password|mot de passe)\b/i.test(text);
  const identifier =
    fields?.identifier ??
    /\b(?:e-?mail|username|identifiant|nom d.utilisateur|courriel)\b/i.test(text);
  const heading = /^(?:sign[ -]?in|log[ -]?in|se connecter|connexion|connectez-vous)\b/i;
  if (
    !challenge &&
    !/\/(?:log-?in|sign-?in|connexion|challenge)(?:[./]|$)/i.test(url.pathname) &&
    !heading.test(page.title.trim()) &&
    !(
      (heading.test(text.trim()) || fields?.password) &&
      (providers.length || (password && identifier))
    )
  )
    return null;
  const prefix = fieldPrefix(host);
  return {
    host,
    current,
    // A name collision must never rebind an existing key from another host.
    vault: vault || !!reserved?.(prefix + '_LOGIN') || !!reserved?.(prefix + '_PASSWORD'),
    providers: challenge ? [] : providers,
    identifier: !challenge && identifier,
    password: !challenge && password,
  };
}

function controls(reply: string) {
  let browser = false;
  let credentials = false;
  const actions: string[] = [];
  function visit(nodes: readonly UiNode[]) {
    for (const { type, props, children } of nodes) {
      if (props['visible'] === false) continue;
      if (type === 'browser') browser = true;
      if (type === 'input' && props['secret']) credentials = true;
      const action = props['action'];
      if (
        type === 'button' &&
        action &&
        typeof action === 'object' &&
        'send' in action &&
        typeof action.send === 'string'
      ) {
        const choice = `${props['label'] ?? ''} ${action.send}`;
        if (/identifiant|credential|password|mot de passe|vault|coffre/i.test(choice))
          credentials = true;
        actions.push(choice);
      }
      visit(children);
    }
  }
  for (const segment of splitInterfaces(reply)) {
    if (segment.kind === 'ui' && segment.spec) visit(segment.spec.nodes);
  }
  return { browser, credentials, actions };
}

const sidePanel =
  /\b(?:ouvr(?:e|ir|ez)|lance|open|start)\s+(?:(?:le|ton|the|your|Google|Fauve|Chrome)\s+){0,3}(?:panneau latéral|side panel|Chrome)\b/i;

export function browserFollowUp(request: string, previous: string, draft: string): string | null {
  if (
    !draft.startsWith('{') &&
    sidePanel.test(draft) &&
    !/\b(?:chrome|side panel|panneau latéral|comment|how)\b/i.test(request)
  )
    return (
      'If the owner requested a web action, try it yourself before asking for help. ' +
      loginInstruction
    );
  const released =
    /^(?:(?:c.est bon|ok)[ ,.!]*)?(?:je t.ai connecté|je suis connecté|j.ai rendu la main|I (?:logged|signed) (?:you )?in|I released the browser|I.m (?:logged|signed) in)[.! ]*$/i.test(
      request.trim(),
    );
  const resumeButton =
    /^(?:J’ai (?:terminé|rendu la main)\. Vérifie la connexion à [a-z0-9.-]+ et reprends ma demande\.|(?:I’m done|I released the browser)\. Check the sign-in on [a-z0-9.-]+ and resume my request\.)$/i.test(
      request.trim(),
    );
  if ((released || resumeButton) && (sidePanel.test(previous) || controls(previous).browser)) {
    const handoff = resumeButton
      ? 'The owner asks to resume. If the browser is still taken over, call browser_reclaim and wait for approval before continuing.'
      : 'The owner reports signing in.';
    return (
      handoff +
      ' Check your open page with browser_read now, then resume the original request. Verify existing results before acting and never repeat completed steps. Report the outcome.'
    );
  }
  return null;
}

export function loginHelp(page: LoginPage | null, reply: string) {
  if (!page?.current()) return null;
  const { browser, credentials, actions } = controls(reply);
  const providers = page.providers.filter(
    (name) => !actions.some((action) => new RegExp(`\\b${name}\\b`, 'i').test(action)),
  );
  if (
    reply &&
    !browser &&
    !credentials &&
    providers.length === page.providers.length &&
    !sidePanel.test(reply) &&
    !/connect|connexion|sign[ -]?(?:in|ed out)|log[ -]?(?:in|ged out)|captcha|passkey|v[ée]rification|authenticat|mot de passe|password|bloqu|blocked|can.t proceed|impossible/i.test(
      reply,
    )
  )
    return null;
  const missing = {
    ...page,
    providers,
    identifier: !credentials && page.identifier,
    password: !credentials && page.password,
  };
  const offer = !!(providers.length || missing.identifier || missing.password);
  return { page: missing, browser, offer, revise: !browser || offer || sidePanel.test(reply) };
}

const block = (spec: unknown) => '```fauve-ui\n' + JSON.stringify(spec) + '\n```';

function methods(page: LoginPage, fr: boolean) {
  const { host, identifier, password } = page;
  const buttons = page.providers.map((name) => ({
    type: 'button',
    label: fr ? `Continuer avec ${name}` : `Continue with ${name}`,
    action: {
      send: fr
        ? `Connecte-toi à ${host} avec ${name} dans ton navigateur, puis reprends ma demande.`
        : `Sign in to ${host} with ${name} in your browser, then resume my request.`,
    },
  }));
  if (!identifier && !password) return [block({ ui: buttons })];
  const prefix = fieldPrefix(host);
  if (page.vault || !isUiSecretName(prefix + '_PASSWORD')) {
    buttons.push({
      type: 'button',
      label: fr ? 'Utiliser mes identifiants' : 'Use my credentials',
      action: {
        send: fr
          ? `Pour ${host}, utilise le coffre et demande les identifiants manquants par carte sécurisée.`
          : `For ${host}, use the vault and ask for missing credentials with secure inputs.`,
      },
    });
    return [block({ ui: buttons })];
  }
  // Separate blocks so choosing SSO cannot submit partially entered credentials.
  const inputs = [
    ...(identifier
      ? [{ bind: 'login', kind: 'text', label: fr ? 'Identifiant' : 'Username or email' }]
      : []),
    ...(password
      ? [{ bind: 'password', kind: 'password', label: fr ? 'Mot de passe' : 'Password' }]
      : []),
  ].map((field) => ({
    type: 'input',
    ...field,
    host,
    secret: prefix + '_' + field.bind.toUpperCase(),
  }));
  const refs = inputs.map((field) => `{${field.bind}}`).join(' ');
  return [
    ...(buttons.length ? [block({ ui: buttons })] : []),
    block({
      title: host,
      ui: [
        ...inputs,
        {
          type: 'button',
          tone: 'primary',
          label: fr ? 'Enregistrer et continuer' : 'Save and continue',
          disabled: '{' + inputs.map((field) => `${field.bind} == ''`).join(' || ') + '}',
          action: {
            send: fr
              ? `Utilise ${refs} pour ${host} et reprends ma demande après connexion.`
              : `Use ${refs} for ${host} and resume my request after sign-in.`,
          },
        },
      ],
    }),
  ];
}

export function loginReply(
  help: NonNullable<ReturnType<typeof loginHelp>>,
  reply: string,
  language: StatusLanguage,
) {
  const { page, browser, offer } = help;
  const fr = language === 'fr';
  const question = fr
    ? `Comment veux-tu te connecter à ${page.host} ?`
    : `How would you like to sign in to ${page.host}?`;
  const handover = fr
    ? 'Pour te connecter toi-même, prends le contrôle ici. Quand tu as terminé, demande-moi de reprendre.'
    : 'To sign in yourself, take control here. When you’re done, ask me to resume.';
  const resume = block({
    type: 'button',
    label: fr ? 'J’ai terminé, reprendre' : 'I’m done, resume',
    action: {
      send: fr
        ? `J’ai terminé. Vérifie la connexion à ${page.host} et reprends ma demande.`
        : `I’m done. Check the sign-in on ${page.host} and resume my request.`,
    },
  });
  const kept = reply
    .split('\n')
    .map((line) =>
      !sidePanel.test(line) || line.includes('{')
        ? line
        : line
            .split(/(?<=[.!?]) +/)
            .filter((part) => !sidePanel.test(part))
            .join(' '),
    )
    .join('\n')
    .trim();
  return {
    question,
    reply: [
      ...(offer ? [question, ...methods(page, fr)] : []),
      ...(!browser ? [handover, block({ type: 'browser' }), resume] : []),
      kept,
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}
