import { translate } from '@/core/i18n';
import { cardMentions, mailtoUrl, telUrl } from '@fauve/shared';
import { copyText, openExternal } from '@/context-menu/clipboard';

const externalProtocols = new Set(['http:', 'https:', 'mailto:', 'tel:']);

export type RichClickHooks = {
  readonly openBot?: (tag: string) => void;
  readonly openCard?: (project: string, card: string) => void;
  readonly openSketch?: (tag: string) => void;
  readonly openBoard?: (tag: string) => void;
  readonly playLink?: (href: string, title: string | null) => boolean;
};

export function handleRichClick(event: Event, hooks: RichClickHooks = {}): void {
  const target = event.target instanceof Element ? event.target : null;
  const toggle = target?.closest('.md-toggle');
  if (toggle) {
    const block = toggle.closest('.code-block');
    const previewing = block?.classList.toggle('previewing') ?? false;
    block?.querySelectorAll(':scope > .code-tools > .md-toggle').forEach((each) => {
      each.textContent = previewing ? 'Raw' : 'Preview';
    });
    return;
  }
  const copy = target?.closest('.code-copy');
  if (copy) {
    const code = copy.closest('.code-block')?.querySelector('pre code')?.textContent ?? '';
    copyText(code).then(
      () => flash(copy, translate('Copied')),
      () => flash(copy, translate('Copy failed')),
    );
    return;
  }
  const board = target?.closest('.board-tag');
  if (board && hooks.openBoard !== undefined) {
    hooks.openBoard(board.textContent ?? '');
    return;
  }
  const page = target?.closest('.sketch-tag');
  if (page && hooks.openSketch !== undefined) {
    hooks.openSketch(page.textContent ?? '');
    return;
  }
  const chip = target?.closest('.mention');
  if (chip && hooks.openBot !== undefined) {
    hooks.openBot(chip.textContent ?? '');
    return;
  }
  const cardChip = target?.closest('.card-mention');
  if (cardChip && hooks.openCard !== undefined) {
    const mention = cardMentions(cardChip.textContent ?? '')[0];
    if (mention !== undefined) {
      hooks.openCard(mention.project, mention.card);
    }
    return;
  }
  const link = event instanceof MouseEvent ? target?.closest('a[href]') : null;
  if (link instanceof HTMLAnchorElement) {
    event.preventDefault();
    if (externalProtocols.has(link.protocol) && link.origin !== window.location.origin) {
      if (link.protocol === 'tel:' || link.protocol === 'mailto:') {
        const app = link.protocol === 'tel:' ? telUrl(link.href) : mailtoUrl(link.href);
        if (app !== null) {
          openExternal(app).catch(() => undefined);
        }
        return;
      }
      if (hooks.playLink?.(link.href, link.textContent?.trim() || null) === true) {
        return;
      }
      openExternal(link.href).catch(() => undefined);
    }
  }
}

const flashes = new WeakMap<Element, ReturnType<typeof setTimeout>>();
function flash(button: Element, label: string): void {
  clearTimeout(flashes.get(button));
  button.textContent = label;
  flashes.set(
    button,
    setTimeout(() => (button.textContent = translate('Copy')), 1500),
  );
}
