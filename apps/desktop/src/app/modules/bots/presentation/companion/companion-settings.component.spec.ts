import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { Bot } from '@fauve/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { CompanionSettings } from '@/modules/bots/presentation/companion/companion-settings.component';

const moss = { id: 'moss', name: 'Moss', appearance: null } as unknown as Bot;

describe('CompanionSettings', () => {
  const golem = signal<Bot | null>(moss);
  const stage = signal('ready');
  const reshaping = signal(false);
  const retire = vi.fn();
  const navigateByUrl = vi.fn(() => Promise.resolve(true));

  beforeEach(() => {
    localStorage.clear();
    golem.set(moss);
    stage.set('ready');
    reshaping.set(false);
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: { navigateByUrl } },
        {
          provide: CompanionFacade,
          useValue: {
            golem,
            stage,
            reshaping,
            retire,
            manner: signal('Calm.'),
            error: signal(null),
          },
        },
      ],
    });
  });

  function open() {
    const fixture = TestBed.createComponent(CompanionSettings);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const press = (label: string, last = false): void => {
      const found = [...host.querySelectorAll('button')].filter(
        (entry) => entry.textContent?.trim() === label,
      );
      (last ? found.at(-1) : found[0])?.click();
      fixture.detectChanges();
    };
    return { host, press };
  }

  it('takes the owner to the forge with the golem they have', () => {
    const { host, press } = open();
    expect(host.textContent).toContain('Moss');
    expect(host.textContent).toContain('Calm.');
    press('Change');
    expect(reshaping()).toBe(true);
    expect(TestBed.inject(HomeViewState).met()).toBe(true);
    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('chooses what this device opens on', () => {
    const { host } = open();
    host.querySelector<HTMLInputElement>('input[value="workshop"]')?.click();
    expect(TestBed.inject(HomeViewState).entry()).toBe('workshop');
  });

  it('asks before it ends the role', () => {
    const { host, press } = open();
    press('End its role');
    expect(retire).not.toHaveBeenCalled();
    expect(host.querySelector('fauve-confirm-dialog')).not.toBeNull();
    press('End its role', true);
    expect(retire).toHaveBeenCalledOnce();
  });

  it('tells a member that the role is the owner’s', () => {
    stage.set('unavailable');
    expect(open().host.textContent).toContain('Only this server');
  });
});
