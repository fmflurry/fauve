import {
  type ComponentRef,
  DestroyRef,
  Directive,
  ElementRef,
  EnvironmentInjector,
  createComponent,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';
import { mascotAppearance } from '@fauve/shared';
import { nameKey } from '@/modules/bots/core/rules/name-key';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import type { ChipBot } from '@/modules/bots/presentation/chat-composer/rich-draft';

type Drawn = {
  readonly text: string;
  readonly face: ComponentRef<BotAvatar>;
};

@Directive({ selector: '[fauveMentionChips]' })
export class MentionChips {
  readonly bots = input.required<readonly ChipBot[]>({ alias: 'fauveMentionChips' });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(EnvironmentInjector);
  private readonly drawn = new Map<HTMLElement, Drawn>();

  constructor() {
    const observer = new MutationObserver(() => this.draw());
    observer.observe(this.host, { childList: true });
    effect(() => {
      this.bots();
      untracked(() => this.draw());
    });
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
      for (const { face } of this.drawn.values()) {
        face.destroy();
      }
      this.drawn.clear();
    });
  }

  private draw(): void {
    for (const [chip, { face }] of this.drawn) {
      if (!this.host.contains(chip)) {
        face.destroy();
        this.drawn.delete(chip);
      }
    }
    const bots = this.bots();
    for (const chip of this.host.querySelectorAll<HTMLElement>('span.mention')) {
      if (!this.host.contains(chip)) {
        continue;
      }
      const drawn = this.drawn.get(chip);
      const text = drawn?.text ?? chip.textContent ?? '';
      const wanted = nameKey(text.replace(/^@/, ''));
      const bot = bots.find((entry) => nameKey(entry.name) === wanted);
      if (bot === undefined) {
        if (drawn !== undefined) {
          this.undraw(chip, drawn);
        }
      } else if (drawn === undefined) {
        this.drawn.set(chip, { text, face: this.card(chip, text, bot) });
      } else {
        this.paint(chip, drawn.face, bot);
      }
    }
  }

  private card(chip: HTMLElement, text: string, bot: ChipBot): ComponentRef<BotAvatar> {
    const document = chip.ownerDocument;
    chip.classList.add('golem-tag');
    const at = document.createElement('span');
    at.className = 'golem-tag-at';
    at.textContent = '@';
    const avatar = document.createElement('fauve-bot-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.className = 'golem-tag-name';
    name.textContent = text.replace(/^@/, '');
    chip.replaceChildren(at, avatar, name);
    const face = createComponent(BotAvatar, {
      environmentInjector: this.injector,
      hostElement: avatar,
    });
    this.paint(chip, face, bot);
    return face;
  }

  private paint(chip: HTMLElement, face: ComponentRef<BotAvatar>, bot: ChipBot): void {
    chip.style.setProperty('--bot-edge', mascotAppearance(bot.id, bot.appearance).eyes);
    face.setInput('botId', bot.id);
    face.setInput('appearance', bot.appearance);
    face.changeDetectorRef.detectChanges();
  }

  private undraw(chip: HTMLElement, drawn: Drawn): void {
    drawn.face.destroy();
    this.drawn.delete(chip);
    chip.classList.remove('golem-tag');
    chip.style.removeProperty('--bot-edge');
    chip.textContent = drawn.text;
  }
}
