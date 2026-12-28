import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Bot, UserPlugin } from '@fauve/shared';
import { describe, expect, it, vi } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';
import { PluginAdmin } from '@/modules/bots/presentation/user-plugins/plugin-admin.component';

const moss = { id: 'moss', name: 'Moss' } as Bot;
const coder = { id: 'coder', name: 'Coder' } as Bot;
const books = {
  manifest: { id: 'books', name: 'Books', fields: [] },
  revision: 3,
  enabled: true,
  grants: [],
  rows: [],
} as unknown as UserPlugin;

function boxes(golem: Bot | null): { host: HTMLElement; change: ReturnType<typeof vi.fn> } {
  const change = vi.fn(async () => true);
  TestBed.configureTestingModule({
    imports: [PluginAdmin],
    providers: [
      provideRouter([]),
      { provide: BotsFacade, useValue: { bots: signal([moss, coder]) } },
      { provide: ShoppingFacade, useValue: { list: signal(null) } },
      { provide: CompanionFacade, useValue: { golem: signal(golem) } },
      { provide: UserPluginsFacade, useValue: { busy: signal(false), change } },
    ],
  });
  const fixture = TestBed.createComponent(PluginAdmin);
  fixture.componentRef.setInput('plugin', books);
  fixture.detectChanges();
  return { host: fixture.nativeElement as HTMLElement, change };
}

const rows = (host: HTMLElement): (string | undefined)[] =>
  [...host.querySelectorAll('h3 ~ label.check')].map((label) => label.textContent?.trim());

describe('PluginAdmin', () => {
  it('shows that the companion always reads a plugin, and grants it to the others', () => {
    const { host, change } = boxes(moss);
    expect(rows(host)).toEqual(['Moss, your golem, always has access', 'Coder']);
    const [own, other] = host.querySelectorAll<HTMLInputElement>('h3 ~ label.check input');
    expect(own.checked && own.disabled).toBe(true);
    other.click();
    expect(change).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'grant', botId: 'coder', allow: true }),
    );
  });

  it('lists every private golem when none of them leads', () => {
    expect(rows(boxes(null).host)).toEqual(['Moss', 'Coder']);
  });
});
