import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import {
  display,
  isUiSecretName,
  looksLikeEmail,
  uiMapData,
  uiNumber,
  uiSecretComputer,
  uiSecretHosts,
  uiSecretKind,
  uiSecretRef,
  uiMailView,
  uiStateValue,
  youtubeVideo,
  type UiMail,
  type UiMapData,
  type UiNode,
  type UiScope,
  type UiSecretKind,
  type UiSpec,
  type UiValue,
  type YoutubeVideo,
} from '@fauve/shared';
import { browserCardView, type BrowserCardView } from '@fauve/shared/browser-card';
import { copyText, mailDevice, openExternal } from '@/context-menu/clipboard';
import { InterfaceStates, QuickPlay } from '@/modules/bots/core/rules/quick-play';
import {
  bars,
  cell,
  chartSummary,
  columns,
  drawnState,
  effects,
  externalUrl,
  itemScope,
  linePoints,
  list,
  mailLinksOf,
  numberProp,
  options,
  pickedIndex,
  prop,
  shown,
  text,
  toggled,
  tone,
  truthy,
  type UiMailLinks,
  type UiOption,
} from '@/modules/bots/core/rules/ui-view';
import { GenUiBrowser } from '@/modules/bots/presentation/gen-ui-browser/gen-ui-browser.component';
import { GenUiMail } from '@/modules/bots/presentation/gen-ui-mail/gen-ui-mail.component';
import { GenUiMap } from '@/modules/bots/presentation/gen-ui-map/gen-ui-map.component';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { YoutubeCard } from '@/modules/bots/presentation/youtube-card/youtube-card.component';
import type { SecretTarget } from '@/modules/bots/core/ports/secrets.port';

const inputMaxLength = 2000;

export type KeepSecret = (
  name: string,
  value: string,
  target: SecretTarget | null,
) => Promise<void>;

function sameScope(a: UiScope, b: UiScope): boolean {
  if (a === b) {
    return true;
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
  );
}

const quotedSecretMinLength = 4;

function quotesSecret(
  steps: ReturnType<typeof effects>,
  pending: readonly (readonly [string, string])[],
): boolean {
  const values = pending
    .map(([, value]) => value)
    .filter((value) => value.length >= quotedSecretMinLength);
  return steps.some(
    (step) =>
      (step.kind === 'send' || step.kind === 'copy') &&
      values.some((value) => step.text.includes(value)),
  );
}

@Component({
  selector: 'fauve-gen-ui',
  imports: [NgTemplateOutlet, MarkdownPipe, YoutubeCard, GenUiMap, GenUiBrowser, GenUiMail],
  templateUrl: './gen-ui.component.html',
  styleUrls: ['./gen-ui.component.css', './gen-ui.data.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GenUi {
  protected readonly tr = translate;

  private readonly states = inject(InterfaceStates);
  private readonly quickPlay = inject(QuickPlay);

  readonly spec = input.required<UiSpec>();
  readonly stateKey = input.required<string>();
  readonly imageSrc = input<(name: string) => string | null>(() => null);
  readonly imageOpen = input<((name: string) => void) | null>(null);
  readonly draft = input(false);
  readonly keepSecret = input<KeepSecret | null>(null);
  readonly computerName = input<(id: string) => string | null>(() => null);
  readonly botId = input<string | null>(null);
  readonly send = output<string>();

  private readonly secretValues = signal<Readonly<Record<string, string>>>({});
  readonly storedSecrets = signal<readonly string[]>([]);
  readonly secretError = signal<string | null>(null);
  readonly storingSecrets = signal(false);
  readonly secretTargets = computed(() => {
    const targets = new Map<string, SecretTarget | null>();
    const walk = (nodes: readonly UiNode[]): void => {
      for (const node of nodes) {
        const name = this.secretName(node);
        if (name !== null && !targets.has(name)) {
          const computer = uiSecretComputer(node);
          const hosts = uiSecretHosts(node);
          targets.set(name, computer !== null ? { computer } : hosts !== null ? { hosts } : null);
        }
        walk(node.children);
      }
    };
    walk(this.spec().nodes);
    return targets;
  });
  readonly secretKinds = computed(() => {
    const kinds = new Map<string, UiSecretKind>();
    const walk = (nodes: readonly UiNode[]): void => {
      for (const node of nodes) {
        const name = this.secretName(node);
        if (name !== null && !kinds.has(name)) {
          kinds.set(name, uiSecretKind(node));
        }
        walk(node.children);
      }
    };
    walk(this.spec().nodes);
    return kinds;
  });
  readonly revealedSecrets = signal<readonly string[]>([]);
  readonly invalidSecrets = signal<readonly string[]>([]);

  readonly state = linkedSignal<Readonly<Record<string, UiValue>>>(
    () => this.states.get(this.stateKey()) ?? this.spec().state,
  );
  readonly scope = computed<UiScope>(() => drawnState(this.spec().nodes, this.state()));
  readonly copied = signal<UiNode | null>(null);
  private readonly maps = new WeakMap<UiNode, { scope: UiScope; data: UiMapData }>();
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.copiedTimer));
  }

  readonly text = text;
  readonly prop = prop;
  readonly shown = shown;
  readonly tone = tone;
  readonly list = list;
  readonly itemScope = itemScope;
  readonly options = options;
  readonly pickedIndex = pickedIndex;
  readonly columns = columns;
  readonly cell = cell;
  readonly bars = bars;
  readonly linePoints = linePoints;
  readonly chartSummary = chartSummary;
  readonly display = display;
  readonly maxLength = inputMaxLength;

  num(node: UiNode, name: string, scope: UiScope, fallback: number): number {
    return numberProp(node, name, scope, fallback);
  }

  flag(node: UiNode, name: string, scope: UiScope): boolean {
    return truthy(prop(node, name, scope));
  }

  bound(node: UiNode, scope: UiScope = this.state()): UiValue {
    const name = node.props['bind'];
    return typeof name === 'string' ? uiStateValue(scope, name) : null;
  }

  boundNumber(node: UiNode, scope: UiScope): number {
    return uiNumber(this.bound(node, this.scope()), numberProp(node, 'min', scope, 0));
  }

  typedNumber(node: UiNode): number | '' {
    const value = uiNumber(this.bound(node), Number.NaN);
    return Number.isNaN(value) ? '' : value;
  }

  private update(values: Readonly<Record<string, UiValue>>): void {
    const next = { ...this.state(), ...values };
    this.state.set(next);
    this.states.set(this.stateKey(), next);
  }

  setBound(node: UiNode, value: UiValue): void {
    const name = node.props['bind'];
    if (typeof name === 'string') {
      this.update({ [name]: value });
    }
  }

  onNumber(node: UiNode, event: Event): void {
    const field = event.target as HTMLInputElement;
    if (Number.isFinite(field.valueAsNumber)) {
      this.setBound(node, field.valueAsNumber);
    } else if (!field.validity.badInput) {
      this.setBound(node, null);
    }
  }

  onText(node: UiNode, event: Event): void {
    this.setBound(node, (event.target as HTMLInputElement).value.slice(0, inputMaxLength));
  }

  secretName(node: UiNode): string | null {
    const name = node.props['secret'];
    return isUiSecretName(name) ? name : null;
  }

  secretTarget(name: string): string {
    const target = this.secretTargets().get(name) ?? null;
    if (target !== null && 'computer' in target) {
      return translate(
        'For {0}',
        this.computerName()(target.computer) ?? translate('the computer {0}', target.computer),
      );
    }
    const hosts = target?.hosts ?? [];
    return hosts.length > 0
      ? translate('For {0}', hosts.join(', '))
      : translate("No site named: it goes to the page this agent's browser has open");
  }

  secretOnComputer(name: string): boolean {
    const target = this.secretTargets().get(name) ?? null;
    return target !== null && 'computer' in target;
  }

  secretUnbound(name: string): boolean {
    return (this.secretTargets().get(name) ?? null) === null;
  }

  secretValue(name: string): string {
    return this.secretValues()[name] ?? '';
  }

  secretKind(name: string): UiSecretKind {
    return this.secretKinds().get(name) ?? 'password';
  }

  secretType(name: string): 'password' | 'email' | 'text' {
    const kind = this.secretKind(name);
    if (kind === 'password') {
      return this.revealedSecrets().includes(name) ? 'text' : 'password';
    }
    return kind;
  }

  toggleReveal(name: string): void {
    this.revealedSecrets.update((names) =>
      names.includes(name) ? names.filter((each) => each !== name) : [...names, name],
    );
  }

  checkSecret(name: string): void {
    const value = this.secretValue(name);
    const bad = this.secretKind(name) === 'email' && value.length > 0 && !looksLikeEmail(value);
    this.invalidSecrets.update((names) => {
      const others = names.filter((each) => each !== name);
      return bad ? [...others, name] : others;
    });
  }

  onSecret(node: UiNode, name: string, event: Event): void {
    const value = (event.target as HTMLInputElement).value.slice(0, inputMaxLength);
    this.secretValues.update((values) => ({ ...values, [name]: value }));
    this.storedSecrets.update((names) => names.filter((each) => each !== name));
    this.secretError.set(null);
    if (this.invalidSecrets().includes(name)) {
      this.checkSecret(name);
    }
    this.setBound(node, value.length > 0 ? uiSecretRef(name) : '');
  }

  onToggle(node: UiNode, event: Event): void {
    this.setBound(node, (event.target as HTMLInputElement).checked);
  }

  onSelect(node: UiNode, choices: readonly UiOption[], event: Event): void {
    const select = event.target as HTMLSelectElement;
    const picked = choices[select.selectedIndex - (select.options.length - choices.length)];
    if (picked !== undefined) {
      this.setBound(node, picked.value);
    }
  }

  isPicked(node: UiNode, option: UiOption, scope: UiScope): boolean {
    const current = this.bound(node);
    return this.flag(node, 'multiple', scope)
      ? Array.isArray(current) && current.includes(option.value)
      : current === option.value;
  }

  pick(node: UiNode, option: UiOption, scope: UiScope): void {
    this.setBound(
      node,
      this.flag(node, 'multiple', scope) ? toggled(this.bound(node), option.value) : option.value,
    );
  }

  act(node: UiNode, scope: UiScope): void {
    const steps = effects(node.props['action'], scope, mailDevice());
    const pending = Object.entries(this.secretValues()).filter(([, value]) => value.length > 0);
    if (pending.length === 0 || !steps.some((step) => step.kind === 'send')) {
      this.run(node, steps);
      return;
    }
    if (this.storingSecrets()) {
      return;
    }
    if (quotesSecret(steps, pending)) {
      this.secretError.set(
        translate('This message would show a secret in the chat, so nothing was stored or sent.'),
      );
      return;
    }
    for (const [name] of pending) {
      this.checkSecret(name);
    }
    if (this.invalidSecrets().length > 0) {
      return;
    }
    const keep = this.keepSecret();
    if (keep === null) {
      this.secretError.set(translate('This chat cannot store a secret, so nothing was sent.'));
      return;
    }
    this.storingSecrets.set(true);
    this.secretError.set(null);
    const targets = this.secretTargets();
    Promise.all(pending.map(([name, value]) => keep(name, value, targets.get(name) ?? null))).then(
      () => {
        this.storingSecrets.set(false);
        const names = pending.map(([name]) => name);
        this.secretValues.update((values) =>
          Object.fromEntries(Object.entries(values).filter(([name]) => !names.includes(name))),
        );
        this.storedSecrets.set(names);
        this.run(node, steps);
      },
      (error: unknown) => {
        this.storingSecrets.set(false);
        const reason =
          error instanceof Error && error.message.length > 0 ? ` ${error.message}` : '';
        this.secretError.set(
          translate('The secret was not stored, so nothing was sent.{0}', reason),
        );
      },
    );
  }

  private run(node: UiNode, steps: ReturnType<typeof effects>): void {
    for (const effect of steps) {
      switch (effect.kind) {
        case 'set':
          this.update(effect.values);
          break;
        case 'send':
          this.send.emit(effect.text);
          break;
        case 'copy':
          copyText(effect.text).then(
            () => this.flashCopied(node),
            () => undefined,
          );
          break;
        case 'open':
          if (!this.quickPlay.playLink(effect.url)) {
            openExternal(effect.url).catch(() => undefined);
          }
          break;
        default: {
          const unhandled: never = effect;
          return unhandled;
        }
      }
    }
  }

  private flashCopied(node: UiNode): void {
    clearTimeout(this.copiedTimer);
    this.copied.set(node);
    this.copiedTimer = setTimeout(() => this.copied.set(null), 1500);
  }

  url(node: UiNode, scope: UiScope): string | null {
    return externalUrl(text(node, 'url', scope));
  }

  mail(node: UiNode, scope: UiScope): UiMailLinks | null {
    return mailLinksOf(node.props['mail'], scope, mailDevice());
  }

  openUrl(event: Event, url: string): void {
    event.preventDefault();
    if (!this.quickPlay.playLink(url)) {
      openExternal(url).catch(() => undefined);
    }
  }

  onTextClick(event: MouseEvent): void {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (link instanceof HTMLAnchorElement) {
      event.preventDefault();
      const url = externalUrl(link.href);
      if (url !== null) {
        this.openUrl(event, url);
      }
    }
  }

  mapData(node: UiNode, scope: UiScope): UiMapData {
    const cached = this.maps.get(node);
    if (cached !== undefined && sameScope(cached.scope, scope)) {
      return cached.data;
    }
    const data = uiMapData(node.props, scope);
    this.maps.set(node, { scope, data });
    return data;
  }

  private readonly browserViews = new WeakMap<UiNode, BrowserCardView>();

  browserCard(node: UiNode): BrowserCardView {
    let view = this.browserViews.get(node);
    if (view === undefined) {
      view = browserCardView(node);
      this.browserViews.set(node, view);
    }
    return view;
  }

  private readonly mailViews = new WeakMap<UiNode, UiMail | null>();

  mailView(node: UiNode): UiMail | null {
    let view = this.mailViews.get(node);
    if (view === undefined) {
      view = uiMailView(node.props);
      this.mailViews.set(node, view);
    }
    return view;
  }

  video(node: UiNode, scope: UiScope): YoutubeVideo | null {
    return youtubeVideo(text(node, 'video', scope));
  }

  openImage(node: UiNode, scope: UiScope): void {
    const name = text(node, 'attachment', scope);
    if (name.length > 0) {
      this.imageOpen()?.(name);
    }
  }

  image(node: UiNode, scope: UiScope): string | null {
    const name = text(node, 'attachment', scope);
    return name.length > 0 ? this.imageSrc()(name) : null;
  }

  headingLevel(node: UiNode, scope: UiScope): number {
    const size = text(node, 'size', scope);
    return size === 'xl' || size === 'lg' ? 3 : 4;
  }

  sizeClass(node: UiNode, scope: UiScope): string {
    const size = text(node, 'size', scope);
    return ['sm', 'md', 'lg', 'xl'].includes(size) ? `size-${size}` : 'size-md';
  }

  gap(node: UiNode, scope: UiScope): string {
    return `${Math.max(0, Math.min(6, numberProp(node, 'gap', scope, 2))) * 0.25}rem`;
  }

  gridColumns(node: UiNode, scope: UiScope): string {
    const count = Math.max(1, Math.min(6, Math.round(numberProp(node, 'columns', scope, 2))));
    return `repeat(${count}, minmax(0, 1fr))`;
  }

  align(node: UiNode, scope: UiScope): string {
    const value = text(node, 'align', scope);
    return ['start', 'center', 'end', 'stretch'].includes(value) ? value : 'stretch';
  }

  progress(node: UiNode, scope: UiScope): { value: number; max: number } {
    const max = Math.max(numberProp(node, 'max', scope, 100), 0.000001);
    return { value: Math.max(0, Math.min(max, numberProp(node, 'value', scope, 0))), max };
  }
}
