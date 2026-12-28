import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { mascotAppearance } from '@fauve/shared';
import type { ChipBot } from '@/modules/bots/presentation/chat-composer/rich-draft';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { MentionChips } from '@/modules/bots/presentation/chat-page/mention-chips.directive';

const doctor: ChipBot = { id: 'doctor-id', name: 'Docteur Golem', appearance: null };
const fixer: ChipBot = { id: 'fixer-id', name: 'Bug Fixer', appearance: null };

@Component({
  imports: [MarkdownPipe, MentionChips],
  template: `<div
    class="rich"
    [fauveMentionChips]="bots()"
    [innerHTML]="text() | markdown: names()"
  ></div>`,
})
class Host {
  readonly bots = signal<readonly ChipBot[]>([doctor, fixer]);
  readonly names = signal<readonly string[]>(['Docteur Golem', 'Bug Fixer']);
  readonly text = signal('ask @docteur golem and @Bug Fixer, please');
}

async function render(): Promise<{
  host: HTMLElement;
  component: Host;
  settle: () => Promise<void>;
}> {
  const fixture = TestBed.createComponent(Host);
  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise<void>((done) => queueMicrotask(done));
  };
  await settle();
  return { host: fixture.nativeElement, component: fixture.componentInstance, settle };
}

describe('MentionChips', () => {
  it('draws a tag of a golem as the composer card: its stone, its name, its eye glow', async () => {
    const { host } = await render();
    const chips = [...host.querySelectorAll<HTMLElement>('.mention')];
    expect(chips).toHaveLength(2);
    for (const [chip, bot] of [
      [chips[0], doctor],
      [chips[1], fixer],
    ] as const) {
      expect(chip?.classList.contains('golem-tag')).toBe(true);
      expect(chip?.querySelector('fauve-bot-avatar svg')).not.toBeNull();
      expect(chip?.querySelector('fauve-bot-avatar')?.getAttribute('data-bot-id')).toBe(bot.id);
      expect(chip?.style.getPropertyValue('--bot-edge')).toBe(
        mascotAppearance(bot.id, bot.appearance).eyes,
      );
    }
    expect(chips.map((chip) => chip.textContent)).toEqual(['@docteur golem', '@Bug Fixer']);
    expect(chips.map((chip) => chip.querySelector('.golem-tag-name')?.textContent)).toEqual([
      'docteur golem',
      'Bug Fixer',
    ]);
    expect(chips.map((chip) => chip.getAttribute('role'))).toEqual(['link', 'link']);
  });

  it('draws the chips again when the message text changes', async () => {
    const { host, component, settle } = await render();
    component.text.set('now @Bug Fixer alone');
    await settle();
    const chips = [...host.querySelectorAll<HTMLElement>('.mention')];
    expect(chips).toHaveLength(1);
    expect(chips[0]?.classList.contains('golem-tag')).toBe(true);
    expect(chips[0]?.querySelector('fauve-bot-avatar')?.getAttribute('data-bot-id')).toBe(fixer.id);
  });

  it('follows a golem whose look changes', async () => {
    const { host, component, settle } = await render();
    const look = { ...mascotAppearance(fixer.id, null), eyes: '#123456' };
    component.bots.set([doctor, { ...fixer, appearance: look }]);
    await settle();
    const chip = host.querySelectorAll<HTMLElement>('.mention')[1];
    expect(chip?.style.getPropertyValue('--bot-edge')).toBe('#123456');
  });

  it('turns a card back into the plain chip when its golem leaves the list', async () => {
    const { host, component, settle } = await render();
    component.bots.set([doctor]);
    await settle();
    const chip = host.querySelectorAll<HTMLElement>('.mention')[1];
    expect(chip?.classList.contains('golem-tag')).toBe(false);
    expect(chip?.querySelector('fauve-bot-avatar')).toBeNull();
    expect(chip?.textContent).toBe('@Bug Fixer');
    expect(chip?.style.getPropertyValue('--bot-edge')).toBe('');
  });

  it('leaves a chip whose golem it does not know as it was', async () => {
    const { host, component, settle } = await render();
    component.bots.set([doctor]);
    component.text.set('ask @Bug Fixer');
    await settle();
    const chip = host.querySelector<HTMLElement>('.mention');
    expect(chip?.classList.contains('golem-tag')).toBe(false);
    expect(chip?.querySelector('fauve-bot-avatar')).toBeNull();
    expect(chip?.textContent).toBe('@Bug Fixer');
  });
});
