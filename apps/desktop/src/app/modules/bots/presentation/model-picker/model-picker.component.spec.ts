import { TestBed } from '@angular/core/testing';
import { ModelPicker } from '@/modules/bots/presentation/model-picker/model-picker.component';

const claude = {
  provider: 'claude',
  models: [
    { id: 'opus', label: 'Opus 5.5', description: 'Best for complex tasks' },
    { id: 'haiku', label: 'Haiku 5.5' },
  ],
  defaultId: 'opus',
  efforts: [
    { id: 'low', label: 'Low' },
    { id: 'medium', label: 'Medium' },
  ],
  defaultEffort: null,
};

const opencode = {
  provider: 'opencode',
  models: [
    { id: 'opencode/big-pickle', label: 'Default / OpenCode/Big Pickle' },
    { id: 'opencode-go/kimi-k3', label: 'OpenCode Go/Kimi K3' },
    { id: 'opencode-go/beam-free', label: 'OpenCode Go/Beam Free' },
  ],
  defaultId: 'opencode/big-pickle',
  efforts: [],
  defaultEffort: null,
};

const agents = [
  { id: 'claude', label: 'Claude Code', installed: true, installHint: null },
  { id: 'opencode', label: 'OpenCode', installed: true, installHint: null },
  {
    id: 'codex',
    label: 'Codex',
    installed: false,
    installHint: 'npm install -g @agentclientprotocol/codex-acp',
  },
];

const text = (node: Element | null | undefined): string =>
  node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

const read = (node: Element | null | undefined): string => {
  const spans = [...(node?.querySelectorAll('span') ?? [])].map(text).filter(Boolean);
  return spans.length > 0 ? spans.join(' ') : text(node);
};

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(ModelPicker);
  fixture.componentRef.setInput('label', 'Claude Code');
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

describe('ModelPicker', () => {
  it('keeps the model options across effort refreshes but picks up catalog edits', () => {
    const { fixture } = render({ list: claude });
    const picker = fixture.componentInstance;
    const options = picker.modelOptions();
    const refreshed = { ...structuredClone(claude), defaultEffort: 'medium' };
    fixture.componentRef.setInput('list', refreshed);
    expect(picker.modelOptions()).toBe(options);
    expect(picker.effortLabel()).toBe('Medium');
    fixture.componentRef.setInput('list', { ...refreshed, defaultId: 'haiku' });
    expect(picker.modelOptions()[1]?.badge).toBe('default');
    fixture.componentRef.setInput('list', {
      ...refreshed,
      defaultId: 'haiku',
      models: refreshed.models.map((model) => ({ ...model, label: model.label + ' new' })),
    });
    expect(picker.modelOptions()[0]?.label).toBe('Opus 5.5 new');
  });

  it('requests accounts only for the installed provider visible in the open menu', () => {
    const { fixture, host } = render({ agents, agent: 'claude', list: claude });
    const requested: string[] = [];
    fixture.componentInstance.accountsRequested.subscribe((id) => requested.push(id));
    const toggle = (newState: string) => {
      host.querySelector('.menu')?.dispatchEvent(Object.assign(new Event('toggle'), { newState }));
      fixture.detectChanges();
    };
    fixture.componentRef.setInput('agents', [...agents]);
    fixture.detectChanges();
    expect(requested).toEqual([]);
    toggle('open');
    fixture.componentRef.setInput('agents', [...agents]);
    fixture.detectChanges();
    expect(requested).toEqual(['claude']);
    fixture.componentRef.setInput('browseAgent', 'opencode');
    fixture.detectChanges();
    toggle('closed');
    fixture.componentRef.setInput('browseAgent', null);
    fixture.detectChanges();
    expect(requested).toEqual(['claude', 'opencode']);
    toggle('open');
    fixture.componentRef.setInput('agent', 'codex');
    fixture.detectChanges();
    expect(requested).toEqual(['claude', 'opencode', 'claude']);
  });

  it('shows a plain chip when the bot cannot pick a provider or a model', () => {
    const { host } = render({ label: 'Echo' });
    expect(host.querySelector('button')).toBeNull();
    expect(text(host)).toBe('Echo');
    expect(host.querySelector('.harness-logo')).toBeNull();
  });

  it('recognizes the Claude Code provider in a read-only chip', () => {
    const { host } = render({ label: 'Claude Code', agent: 'claude-code' });
    expect(host.querySelector('.plain .harness-logo-claude')).not.toBeNull();
  });

  it('shows one chip with the provider icon, the model, and the effort', () => {
    const { host } = render({ agents, agent: 'claude', list: claude, effort: 'medium' });
    const chip = host.querySelector('button.chip');
    expect(chip?.getAttribute('popovertarget')).toBe('fauve-model-menu');
    expect(chip?.querySelector('.harness-logo-claude')).not.toBeNull();
    expect(read(chip)).toBe('Opus 5.5 · Medium');
    expect(chip?.getAttribute('aria-label')).toBe('Model: Opus 5.5, Medium. Change model');
  });

  it('shows the active companion brain even while previewing another provider', () => {
    const { fixture, host } = render({
      companion: true,
      agents,
      list: { ...claude, defaultEffort: 'medium' },
      browseAgent: 'opencode',
      browseList: opencode,
    });
    const chip = host.querySelector('button.chip');
    expect(read(chip)).toBe('Claude Code · Opus 5.5 · Medium');
    expect(chip?.getAttribute('title')).toBe('Claude Code · Opus 5.5 · Medium');
    fixture.componentRef.setInput('value', 'haiku');
    fixture.componentRef.setInput('effort', 'low');
    fixture.detectChanges();
    expect(read(chip)).toBe('Claude Code · Haiku 5.5 · Low');
    expect(chip?.getAttribute('aria-label')).toContain('Claude Code · Haiku 5.5 · Low');
  });

  it('uses Default when the companion provider offers choices without naming defaults', () => {
    const { host } = render({
      companion: true,
      agents,
      agent: 'claude',
      label: 'Claude Code',
      list: { ...claude, defaultId: null },
    });
    expect(read(host.querySelector('.chip'))).toBe('Claude Code · Default · Default');
  });

  it('shows the saved effort once while the companion catalog is unavailable', () => {
    const { host } = render({
      companion: true,
      agents,
      agent: 'claude',
      label: 'Claude Code · high',
      effort: 'high',
      list: null,
    });
    expect(read(host.querySelector('.chip'))).toBe('Claude Code · Default · high');
  });

  it('names the browsed harness without repeating the logo from the rail', () => {
    const { fixture, host } = render({ agents, agent: 'codex', list: null });
    expect(host.querySelector('button.chip .harness-logo-codex')).not.toBeNull();
    expect(text(host.querySelector('.provider'))).toBe('Codex');
    expect(host.querySelector('.provider .harness-logo')).toBeNull();
    for (const agent of agents) {
      expect(
        host.querySelector(`.rail .harness-logo-${agent.id}`)?.getAttribute('aria-hidden'),
      ).toBe('true');
    }
    fixture.componentRef.setInput('browseAgent', 'opencode');
    fixture.detectChanges();
    expect(host.querySelector('button.chip .harness-logo-codex')).not.toBeNull();
    expect(text(host.querySelector('.provider'))).toBe('OpenCode');
    expect(host.querySelector('.provider .harness-logo')).toBeNull();
  });

  it('lists the providers as icons, marks the bot one, and never picks one not installed', () => {
    const { fixture, host } = render({ agents, agent: null, list: claude });
    const picks: (string | null)[] = [];
    fixture.componentInstance.browsed.subscribe((agent) => picks.push(agent));
    const rail = [...host.querySelectorAll<HTMLButtonElement>('.rail button')];
    expect(rail.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Claude Code',
      'OpenCode',
      'Codex, not installed',
    ]);
    expect(rail.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    rail[0]?.click();
    rail[2]?.click();
    rail[1]?.click();
    expect(picks).toEqual(['opencode']);
  });

  it('previews a model before committing a provider change', () => {
    const { fixture, host } = render({
      agents,
      agent: 'claude',
      list: claude,
      value: 'haiku',
      effort: 'low',
      browseAgent: 'opencode',
      browseList: opencode,
    });
    const picker = fixture.componentInstance;
    const previews: { agent: string; model: string | null }[] = [];
    const picks: (string | null)[] = [];
    const browses: (string | null)[] = [];
    picker.preview.subscribe((choice) => previews.push(choice));
    picker.picked.subscribe((model) => picks.push(model));
    picker.browsed.subscribe((agent) => browses.push(agent));
    expect(read(host.querySelector('button.chip'))).toBe('Haiku 5.5 · Low');
    expect(text(host.querySelector('.provider'))).toBe('OpenCode');
    expect(text(host.querySelector('.hint'))).toContain(
      'The new provider starts a fresh session with your chat history.',
    );
    const rail = [...host.querySelectorAll<HTMLButtonElement>('.rail button')];
    expect(rail.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Model"]')!;
    expect(field.value).toBe('');
    expect(host.querySelector('[aria-label="Effort"]')).toBeNull();
    field.click();
    fixture.detectChanges();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')][0]?.click();
    expect(previews).toEqual([{ agent: 'opencode', model: 'opencode-go/kimi-k3' }]);
    expect(picks).toEqual([]);
    rail[0]?.click();
    host
      .querySelector('[popover]')!
      .dispatchEvent(Object.assign(new Event('toggle'), { newState: 'closed' }));
    expect(browses).toEqual([null, null]);
  });

  it('says the list is loading, and then that the provider picks its own model when it has none', () => {
    const { fixture, host } = render({
      agents,
      agent: null,
      list: null,
      loading: true,
      label: 'Echo',
    });
    expect(read(host.querySelector('button.chip'))).toBe('Echo');
    expect(text(host.querySelector('.panel [aria-busy="true"] .sr-only'))).toBe(
      "Loading this provider's models…",
    );
    const picks: (string | null)[] = [];
    fixture.componentInstance.browsed.subscribe((agent) => picks.push(agent));
    const rail = [...host.querySelectorAll<HTMLButtonElement>('.rail button')];
    expect(rail.every((button) => button.disabled)).toBe(true);
    rail[1]?.click();
    expect(picks).toEqual([]);
    fixture.componentRef.setInput('loading', false);
    fixture.detectChanges();
    expect(text(host.querySelector('.panel .empty'))).toBe('This provider picks its own model.');
  });

  it('says why a list could not be read, offers Try again, and never offers to move there', () => {
    const reason = 'The model list could not be read from the agent: model list timed out';
    const { fixture, host } = render({
      agents,
      agent: 'opencode',
      list: null,
      listError: reason,
      label: 'OpenCode',
    });
    const retries: unknown[] = [];
    fixture.componentInstance.retry.subscribe(() => retries.push(true));
    expect(text(host.querySelector('.panel [role="alert"]'))).toBe(reason);
    expect(host.querySelector('.panel .empty')).toBeNull();
    host.querySelector<HTMLButtonElement>('.panel button.use')?.click();
    expect(retries).toEqual([true]);
    fixture.componentRef.setInput('agent', 'claude');
    fixture.componentRef.setInput('list', claude);
    fixture.componentRef.setInput('listError', null);
    fixture.componentRef.setInput('browseAgent', 'opencode');
    fixture.componentRef.setInput('browseError', reason);
    fixture.detectChanges();
    expect(text(host.querySelector('.panel [role="alert"]'))).toBe(reason);
    expect(text(host.querySelector('.panel button.use'))).toBe('Try again');
  });

  describe('host sign-in under a signed-out list (ADR 0248)', () => {
    const vibeAgents = [
      ...agents,
      { id: 'vibe', label: 'Mistral Vibe', installed: true, installHint: null },
    ];
    const reason =
      'The model list could not be read from the agent: Missing API key for mistral provider. Not signed in on the host: Sign it in from Providers, or run vibe --setup on the host.';
    const signedOut = (extra: Record<string, unknown> = {}) =>
      render({
        agents: vibeAgents,
        agent: 'vibe',
        list: null,
        listError: reason,
        listSignedOut: true,
        hostSignInAgents: ['vibe', 'claude'],
        label: 'Mistral Vibe',
        ...extra,
      });
    const actions = (host: HTMLElement): string[] =>
      [...host.querySelectorAll('.panel .error-actions button')].map(text);

    it('shows Sign in next to Try again, right under the error, and starts the shown agent', () => {
      const { fixture, host } = signedOut();
      const alert = host.querySelector('.panel p.error[role="alert"]');
      expect(text(alert)).toBe(reason);
      expect(alert?.nextElementSibling?.classList.contains('error-actions')).toBe(true);
      expect(actions(host)).toEqual(['Try again', 'Sign in']);
      const started: string[] = [];
      fixture.componentInstance.hostSignInStarted.subscribe((agent) => started.push(agent));
      host.querySelector<HTMLButtonElement>('.panel button.host-sign-in')?.click();
      expect(started).toEqual(['vibe']);
    });

    it('hides Sign in when the agent cannot sign in from the app, or the list failed otherwise', () => {
      expect(actions(signedOut({ hostSignInAgents: ['claude'] }).host)).toEqual(['Try again']);
      expect(actions(signedOut({ listSignedOut: false }).host)).toEqual(['Try again']);
      expect(actions(signedOut({ hostSignInAgents: [] }).host)).toEqual(['Try again']);
    });

    it('follows the browsed provider: its own code and its own canSignIn', () => {
      const { fixture, host } = render({
        agents: vibeAgents,
        agent: 'claude',
        list: claude,
        browseAgent: 'vibe',
        browseError: reason,
        browseSignedOut: true,
        hostSignInAgents: ['vibe'],
      });
      expect(actions(host)).toEqual(['Try again', 'Sign in']);
      const started: string[] = [];
      fixture.componentInstance.hostSignInStarted.subscribe((agent) => started.push(agent));
      host.querySelector<HTMLButtonElement>('.panel button.host-sign-in')?.click();
      expect(started).toEqual(['vibe']);
      fixture.componentRef.setInput('browseSignedOut', false);
      fixture.componentRef.setInput('listSignedOut', true);
      fixture.detectChanges();
      expect(actions(host)).toEqual(['Try again']);
    });

    it('shows the steps, the progress, and the sign-in error of the shared flow', () => {
      const { fixture, host } = signedOut({
        hostSignIn: { agent: 'vibe', phase: 'starting', url: null, needsCode: true, error: null },
      });
      expect(actions(host)).toEqual(['Try again']);
      expect(text(host.querySelector('.host-steps [role="status"]'))).toBe(
        'Starting the sign-in on the host…',
      );
      const waiting = {
        agent: 'vibe',
        phase: 'waiting',
        url: 'https://console.mistral.ai/sign-in?attempt=1',
        needsCode: false,
        error: null,
      };
      fixture.componentRef.setInput('hostSignIn', waiting);
      fixture.detectChanges();
      expect(host.querySelector('.host-steps a.page-link')?.getAttribute('href')).toBe(waiting.url);
      const dones: unknown[] = [];
      fixture.componentInstance.hostSignInDone.subscribe(() => dones.push(true));
      host.querySelector<HTMLButtonElement>('.host-steps button.done')?.click();
      expect(dones).toEqual([true]);
      fixture.componentRef.setInput('hostSignIn', { ...waiting, phase: 'finishing' });
      fixture.detectChanges();
      const done = host.querySelector<HTMLButtonElement>('.host-steps button.done');
      expect(text(done)).toBe('Checking…');
      expect(done?.disabled).toBe(true);
      fixture.componentRef.setInput('hostSignIn', {
        ...waiting,
        error: 'Mistral Vibe: not finished yet',
      });
      fixture.detectChanges();
      expect(text(host.querySelector('.host-steps p.error[role="alert"]'))).toBe(
        'Mistral Vibe: not finished yet',
      );
      const cancels: unknown[] = [];
      fixture.componentInstance.hostSignInCancelled.subscribe(() => cancels.push(true));
      host.querySelector<HTMLButtonElement>('.host-steps button.link')?.click();
      expect(cancels).toEqual([true]);
    });

    it("sends a page's code for an agent that needs one, and shows no other agent's steps", () => {
      const { fixture, host } = signedOut({
        agent: 'claude',
        hostSignIn: {
          agent: 'claude',
          phase: 'waiting',
          url: 'https://claude.ai/oauth',
          needsCode: true,
          error: null,
        },
      });
      const codes: string[] = [];
      fixture.componentInstance.hostSignInCode.subscribe((code) => codes.push(code));
      const field = host.querySelector<HTMLInputElement>('.host-steps input[name="code"]')!;
      field.value = 'abc123#state';
      host
        .querySelector<HTMLFormElement>('.host-steps form')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
      expect(codes).toEqual(['abc123#state']);
      expect(field.value).toBe('');
      fixture.componentRef.setInput('agent', 'vibe');
      fixture.detectChanges();
      expect(host.querySelector('.host-steps')).toBeNull();
      expect(actions(host)).toEqual(['Try again', 'Sign in']);
    });
  });

  it('asks for the key of an account the shown provider is not signed in to', () => {
    const go = {
      id: 'opencode-go',
      label: 'OpenCode Go',
      signedIn: false,
      keyUrl: 'https://opencode.ai/go',
    };
    const { fixture, host } = render({
      agents,
      agent: 'claude',
      list: claude,
      signIns: { claude: [], opencode: [go] },
    });
    expect(host.querySelector('.sign-in')).toBeNull();
    fixture.componentRef.setInput('browseAgent', 'opencode');
    fixture.componentRef.setInput('browseList', opencode);
    fixture.detectChanges();
    const form = host.querySelector<HTMLFormElement>('div.sign-in form');
    expect(text(host.querySelector('div.sign-in > p'))).toBe(
      "Sign in to OpenCode Go to use your subscription's models.",
    );
    const sent: unknown[] = [];
    fixture.componentInstance.signedIn.subscribe((value) => sent.push(value));
    const key = form?.querySelector<HTMLInputElement>('input[aria-label="OpenCode Go API key"]');
    expect(key?.type).toBe('password');
    if (key) {
      key.value = '  demo-token-11111 ';
    }
    form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    expect(sent).toEqual([{ agent: 'opencode', account: 'opencode-go', key: 'demo-token-11111' }]);
    expect(key?.value).toBe('');

    fixture.componentRef.setInput('signingIn', 'opencode-go');
    fixture.componentRef.setInput('signInError', 'Invalid credential');
    fixture.detectChanges();
    const button = host.querySelector<HTMLButtonElement>('.sign-in button[type="submit"]');
    expect(text(button)).toBe('Signing in…');
    expect(button?.disabled).toBe(true);
    expect(text(host.querySelector('.sign-in [role="alert"]'))).toBe('Invalid credential');

    fixture.componentRef.setInput('signIns', { opencode: [{ ...go, signedIn: true }] });
    fixture.detectChanges();
    expect(host.querySelector('div.sign-in')).toBeNull();
    const replace = host.querySelector<HTMLDetailsElement>('details.sign-in');
    expect(replace?.open).toBe(false);
    expect(text(replace?.querySelector('summary'))).toBe(
      'Signed in to OpenCode Go. Its models missing? Replace the key.',
    );
    expect(replace?.querySelector('input[aria-label="OpenCode Go API key"]')).not.toBeNull();
  });

  it("says why the shown provider's accounts could not be read", () => {
    const reason = 'The host gateway is older than this app and cannot sign in to accounts.';
    const { fixture, host } = render({
      agents,
      agent: 'claude',
      list: claude,
      signInsFailed: { opencode: reason },
    });
    expect(host.querySelector('.panel [role="alert"]')).toBeNull();
    fixture.componentRef.setInput('browseAgent', 'opencode');
    fixture.componentRef.setInput('browseList', opencode);
    fixture.detectChanges();
    expect(text(host.querySelector('.panel [role="alert"]'))).toBe(reason);
  });

  it('shows a skeleton while a browsed list loads', () => {
    const { host } = render({
      agents,
      agent: 'claude',
      list: claude,
      browseAgent: 'opencode',
      browseLoading: true,
    });
    expect(text(host.querySelector('.panel [aria-busy="true"] .sr-only'))).toBe(
      "Loading this provider's models…",
    );
  });

  it('moves the bot to a browsed provider with no model list, as it is', () => {
    for (const browseList of [null, { ...opencode, models: [], defaultId: null }]) {
      const { fixture, host } = render({
        agents,
        agent: 'claude',
        list: claude,
        browseAgent: 'opencode',
        browseList,
      });
      const moved: { agent: string; model: string | null }[] = [];
      fixture.componentInstance.chosen.subscribe((choice) => moved.push(choice));
      const use = [...host.querySelectorAll<HTMLButtonElement>('.panel button')].find(
        (button) => text(button) === 'Use OpenCode',
      );
      use?.click();
      expect(moved).toEqual([{ agent: 'opencode', model: null }]);
    }
  });

  it("moves the bot to a browsed provider's default as no model of its own", () => {
    const { fixture, host } = render({
      agents,
      agent: 'claude',
      list: claude,
      browseAgent: 'opencode',
      browseList: opencode,
    });
    const moved: { agent: string; model: string | null }[] = [];
    fixture.componentInstance.chosen.subscribe((choice) => moved.push(choice));
    host.querySelector<HTMLInputElement>('input[aria-label="Model"]')!.click();
    fixture.detectChanges();
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    options.find((option) => read(option) === 'Big Pickle default')?.click();
    expect(moved).toEqual([]);
    fixture.componentRef.setInput('browseModel', null);
    fixture.detectChanges();
    host.querySelector<HTMLButtonElement>('.use')!.click();
    expect(moved).toEqual([{ agent: 'opencode', model: null }]);
  });

  it('shows the target model efforts while another provider is working', () => {
    const { fixture, host } = render({
      agents,
      agent: 'opencode',
      list: opencode,
      effort: 'low',
      browseAgent: 'claude',
      browseList: claude,
      browseModel: null,
      working: true,
    });
    const picker = fixture.componentInstance;
    const picked: (string | null)[] = [];
    picker.effortPicked.subscribe((effort) => picked.push(effort));
    const effort = host.querySelector<HTMLButtonElement>('button[aria-label="Effort"]')!;
    expect(read(effort)).toBe('Default');
    effort.click();
    fixture.detectChanges();
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map(read)).toEqual(['Default', 'Low', 'Medium']);
    options[2]!.click();
    expect(picked).toEqual(['medium']);
    fixture.componentRef.setInput('browseEffort', 'medium');
    fixture.componentRef.setInput('saving', { agent: 'claude', model: null, effort: 'medium' });
    fixture.detectChanges();
    expect(read(effort)).toBe('Medium');
    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    expect(text(host.querySelector('.saving'))).toContain('Waiting for the current turn');
  });

  it('shows a picked model at once, saving, with the effort as a skeleton until the list settles', () => {
    const { fixture, host } = render({
      agents,
      agent: 'claude',
      list: claude,
      value: null,
      effort: 'low',
      saving: { model: 'haiku' },
    });
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Model"]')!.value).toBe(
      'Haiku 5.5',
    );
    expect(text(host.querySelector('.saving'))).toBe('Saving…');
    const skeleton = host.querySelector('.panel [aria-busy="true"]');
    expect(text(skeleton?.querySelector('.sr-only'))).toBe('Loading efforts…');
    expect(skeleton?.getAttribute('role')).toBeNull();
    expect(host.querySelector('[aria-label="Effort"]')).toBeNull();
    fixture.componentRef.setInput('saving', null);
    fixture.componentRef.setInput('saveError', 'Gateway refused');
    fixture.detectChanges();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Model"]')!.value).toBe(
      'Opus 5.5',
    );
    expect(host.querySelector('.saving')?.getAttribute('role')).toBe('status');
    expect(text(host.querySelector('.saving'))).toBe('');
    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    expect(text(host.querySelector('[role="alert"]'))).toBe('Gateway refused');
  });

  it('lets the user pick another saved model while its effort list is pending', () => {
    const { host, fixture } = render({
      agents,
      agent: 'claude',
      list: { ...claude, defaultEffort: 'low' },
      value: 'haiku',
      loadingEfforts: true,
    });
    expect(read(host.querySelector('.chip'))).toBe('Haiku 5.5');
    expect(text(host.querySelector('.saving'))).toBe('');
    expect(host.querySelector('[aria-label="Effort"]')).toBeNull();
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Model"]')!;
    expect(field.disabled).toBe(false);
    field.click();
    fixture.detectChanges();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  });

  it('shows a picked effort at once while it saves', () => {
    const { host } = render({
      agents,
      agent: 'claude',
      list: claude,
      effort: 'low',
      saving: { effort: 'medium' },
    });
    expect(read(host.querySelector('button[aria-label="Effort"]'))).toBe('Medium');
    expect(text(host.querySelector('.saving'))).toBe('Saving…');
    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("splits OpenCode's models into OpenCode Go, Free, and Pay per use, with clean names", () => {
    const { fixture, host } = render({ agents, agent: 'opencode', list: opencode });
    expect(text(host.querySelector('.provider'))).toBe('OpenCode');
    host.querySelector<HTMLInputElement>('input[aria-label="Model"]')!.click();
    fixture.detectChanges();
    const rows = [...host.querySelectorAll('.list .section, .list [role="option"]')].map(read);
    expect(rows).toEqual([
      'OpenCode Go',
      'Kimi K3',
      'Free',
      'Beam Free Go',
      'Pay per use',
      'Big Pickle default',
    ]);
  });

  it('picks a model from the dropdown, or the default as no model of its own', () => {
    const { fixture, host } = render({
      agents,
      agent: 'opencode',
      list: opencode,
      value: 'opencode-go/kimi-k3',
    });
    const picks: (string | null)[] = [];
    fixture.componentInstance.picked.subscribe((model) => picks.push(model));
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Model"]')!;
    expect(field.value).toBe('Kimi K3');
    field.click();
    fixture.detectChanges();
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    const menu = host.querySelector<HTMLElement>('[popover]')!;
    menu.hidePopover = vi.fn();
    options[2]?.click();
    expect(menu.hidePopover).not.toHaveBeenCalled();
    field.click();
    fixture.detectChanges();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')][1]?.click();
    expect(picks).toEqual([null, 'opencode-go/beam-free']);
  });

  it('shows Auto on the chip and allows a manual effort override', () => {
    const auto = { id: 'fauve-auto', label: 'Auto' };
    const list = { ...claude, efforts: [auto, ...claude.efforts] };
    const { fixture, host } = render({ agents, agent: 'claude', list, effort: auto.id });
    const picks: (string | null)[] = [];
    fixture.componentInstance.effortPicked.subscribe((value) => picks.push(value));
    expect(read(host.querySelector('button.chip'))).toBe('Opus 5.5 · Auto');
    host.querySelector<HTMLButtonElement>('button[aria-label="Effort"]')?.click();
    fixture.detectChanges();
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map(read)).toEqual(['Default', 'Auto', 'Low', 'Medium']);
    options[2]?.click();
    expect(picks).toEqual(['low']);
  });

  it('offers the effort as a dropdown only when the provider lists efforts', () => {
    const { fixture, host } = render({ agents, agent: 'claude', list: claude, effort: null });
    const picks: (string | null)[] = [];
    fixture.componentInstance.effortPicked.subscribe((effort) => picks.push(effort));
    const field = host.querySelector<HTMLButtonElement>('button[aria-label="Effort"]')!;
    expect(read(field)).toBe('Default');
    field.click();
    fixture.detectChanges();
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map(read)).toEqual(['Default', 'Low', 'Medium']);
    options[1]?.click();
    expect(picks).toEqual(['low']);
    const none = render({ agents, agent: 'opencode', list: opencode }).host;
    expect(none.querySelector('[aria-label="Effort"]')).toBeNull();
  });

  it('says the providers did not load, in the menu and on a plain chip', () => {
    const { host } = render({ agents, agent: 'claude', list: claude, agentsFailed: true });
    expect(text(host.querySelector('.panel [role="status"]'))).toBe('Could not load providers');
    const plain = render({ label: 'Echo', agentsFailed: true }).host;
    expect(plain.querySelector('.chip.plain')?.getAttribute('title')).toBe(
      'Could not load providers',
    );
  });
});
