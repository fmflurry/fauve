import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Bot } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { DeleteBotDialog } from './delete-bot-dialog.component';

const nimbus = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Nimbus' } as Bot;

describe('DeleteBotDialog', () => {
  let request: ReturnType<typeof signal<Bot | null>>;
  let bots: ReturnType<typeof signal<Bot[]>>;
  let calls: string[];

  beforeEach(() => {
    request = signal<Bot | null>(null);
    bots = signal<Bot[]>([nimbus]);
    calls = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BotsFacade,
          useValue: {
            deleteRequest: request,
            bots,
            cancelDelete: () => {
              calls.push('cancel');
              request.set(null);
            },
            confirmDelete: () => {
              calls.push('confirm');
              request.set(null);
            },
          },
        },
      ],
    });
  });

  function open() {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const fixture = TestBed.createComponent(DeleteBotDialog);
    document.body.append(fixture.nativeElement as HTMLElement);
    request.set(nimbus);
    fixture.detectChanges();
    TestBed.tick();
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, root, opener };
  }

  it('names the bot and what goes, and starts on Cancel', () => {
    const { root } = open();
    const dialog = root.querySelector('[role="alertdialog"]');
    expect(dialog?.querySelector('h2')?.textContent).toBe('Delete Nimbus?');
    expect(dialog?.textContent).toContain(
      "Nimbus's conversation, memory, routines, and workspace files",
    );
    expect(document.activeElement?.textContent).toBe('Cancel');
  });

  it('cancels on Escape and gives focus back', () => {
    const { root, opener, fixture } = open();
    root
      .querySelector('[role="alertdialog"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(calls).toEqual(['cancel']);
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('deletes only on the Delete button, and keeps Tab inside the dialog', () => {
    const { root } = open();
    const [cancel, remove] = [...root.querySelectorAll<HTMLButtonElement>('.dialog button')];
    remove?.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    remove?.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cancel);
    remove?.click();
    expect(calls).toEqual(['confirm']);
  });

  it("moves focus to the open bot's row once the deleted bot leaves the list", () => {
    const list = document.createElement('fauve-bot-list');
    list.innerHTML = '<ul><li class="selected"><button class="row">Cirrus</button></li></ul>';
    document.body.append(list);
    const { root, fixture } = open();
    root.querySelectorAll<HTMLButtonElement>('.dialog button')[1]?.click();
    bots.set([]);
    fixture.detectChanges();
    TestBed.tick();
    expect(document.activeElement?.textContent).toBe('Cirrus');
    list.remove();
  });
});
