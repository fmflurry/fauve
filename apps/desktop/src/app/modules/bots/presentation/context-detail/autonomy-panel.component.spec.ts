import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { LoadBotContextUseCase } from '@/modules/bots/application/use-cases/load-bot-context.use-case';
import { AutonomyPanel } from './autonomy-panel.component';

describe('scheduled checks', () => {
  it('changes the check independently from goals and refuses command lines', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const spending = { tokens: 0, missing: 0 };
    const autonomy = vi.fn(() =>
      of({
        policy: { dailyTokens: 0, nightlyReview: false, deferredSkills: [] },
        skills: [],
        spending,
        routines: [
          {
            id,
            policy: { dailyTokens: 120, goal: null },
            spending,
            queued: false,
            results: [],
            review: null,
          },
        ],
      }),
    );
    TestBed.configureTestingModule({
      providers: [{ provide: LoadBotContextUseCase, useValue: { autonomy } }],
    });
    const fixture = TestBed.createComponent(AutonomyPanel);
    fixture.componentRef.setInput('botId', 'bot');
    fixture.componentRef.setInput('routines', [{ id, kind: 'cron', name: 'Inbox', runs: [] }]);
    fixture.detectChanges();
    fixture.componentInstance.toggle();
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const form = host.querySelector<HTMLFormElement>('.plan form');
    const mode = form?.querySelector<HTMLSelectElement>('select[name=check]');
    const script = form?.querySelector<HTMLInputElement>('[name=script]');
    if (!form || !mode || !script) throw new Error('Expected routine check controls');
    const choose = (value: string) => {
      mode.value = value;
      mode.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    const save = () => form.dispatchEvent(new Event('submit', { cancelable: true }));
    choose('chat');
    expect(script.required).toBe(false);
    save();
    expect(autonomy).toHaveBeenLastCalledWith('bot', {
      kind: 'routine',
      routineId: id,
      policy: { dailyTokens: 120, goal: null, check: 'new-messages' },
    });
    choose('script');
    expect(script.required).toBe(true);
    script.value = 'inbox --changed';
    save();
    expect(autonomy).toHaveBeenCalledTimes(2);
    script.value = 'inbox';
    save();
    expect(autonomy).toHaveBeenLastCalledWith('bot', {
      kind: 'routine',
      routineId: id,
      policy: { dailyTokens: 120, goal: null, check: { script: 'inbox' } },
    });
  });
});
