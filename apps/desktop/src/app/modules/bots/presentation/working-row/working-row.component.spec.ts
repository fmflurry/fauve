import { Preferences } from '@/core/preferences';
import { TestBed } from '@angular/core/testing';
import { WorkActor } from './work-actor.component';
import { WorkingRow } from '@/modules/bots/presentation/working-row/working-row.component';

const botId = '11111111-1111-4111-8111-111111111111';

function render() {
  const fixture = TestBed.createComponent(WorkingRow);
  fixture.componentRef.setInput('startedAt', Date.now() - 3_000);
  fixture.componentRef.setInput('botId', botId);
  fixture.detectChanges();
  return fixture;
}

describe('WorkingRow', () => {
  it('shows the busy golem, never a spinner, and what the bot is doing', () => {
    const fixture = render();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.spinner')).toBeNull();
    const avatar = host.querySelector(`fauve-bot-avatar[data-bot-id="${botId}"]`);
    expect(avatar?.classList.contains('busy')).toBe(true);
    expect(avatar?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('.status')?.textContent?.trim()).toBe('Reading your message');
    expect(host.querySelector('.elapsed')?.textContent?.trim()).toBe('3s');
    fixture.componentRef.setInput('status', 'Vérification du statut de l’entreprise');
    fixture.detectChanges();
    expect(host.querySelector('.status')?.textContent?.trim()).toBe(
      'Vérification du statut de l’entreprise',
    );
  });

  it('can hide all activity from the first status and reopen on the latest step', () => {
    const fixture = render();
    const host: HTMLElement = fixture.nativeElement;
    const actor = host.querySelector('fauve-work-actor');
    const toggle = host.querySelector('button')!;
    expect(toggle.getAttribute('aria-label')).toBe('Hide activity');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    toggle.click();
    fixture.detectChanges();
    fixture.componentRef.setInput('status', 'Searching the web');
    fixture.detectChanges();
    fixture.componentRef.setInput('status', 'Checking the map');
    fixture.componentRef.setInput('startedAt', Date.now() - 29_000);
    fixture.detectChanges();
    expect(host.querySelector('fauve-work-actor')).toBe(actor);
    expect(host.textContent?.trim()).toBe('');
    expect(host.querySelector('details')).toBeNull();
    expect(toggle.getAttribute('aria-label')).toBe('Show activity');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Checking the map');
    expect(host.querySelector('.elapsed')?.textContent).toBe('29s');
    expect(host.querySelector('details')?.open).toBe(false);
    expect(host.querySelector('ol')?.textContent).toContain('Searching the web');
  });

  it('identifies the golem even when its activity is hidden', () => {
    const fixture = render();
    fixture.componentRef.setInput('author', 'Nova');
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const toggle = host.querySelector('button')!;
    expect(toggle.getAttribute('aria-label')).toBe('Hide activity for Nova');
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-label')).toBe('Show activity for Nova');
  });

  it('uses the real phase, keeps a bounded activity list, and stops when asked', () => {
    const fixture = render();
    const host: HTMLElement = fixture.nativeElement;
    const actor = () => host.querySelector('fauve-work-actor')?.getAttribute('data-pose');
    expect(actor()).toBe('read');
    fixture.componentRef.setInput('status', 'Session: Recherche sur le web');
    fixture.detectChanges();
    expect(actor()).toBe('search');
    fixture.componentRef.setInput('source', 'delta');
    fixture.detectChanges();
    expect(actor()).toBe('write');
    expect(host.querySelectorAll('details li')).toHaveLength(2);
    expect(host.textContent).not.toContain('Session:');
    for (let i = 0; i < 30; i++) {
      fixture.componentRef.setInput('status', 'Step ' + i);
      fixture.detectChanges();
    }
    const steps = host.querySelectorAll('details li');
    expect(steps).toHaveLength(24);
    expect(steps[0]?.textContent?.trim()).toBe('Step 29');
    expect(steps[23]?.textContent?.trim()).toBe('Step 6');
    fixture.componentRef.setInput('startedAt', Date.now() - 60_000);
    fixture.detectChanges();
    expect(actor()).toBe('tired');
    fixture.componentRef.setInput('startedAt', Date.now() - 62_000);
    fixture.detectChanges();
    expect(actor()).toBe('write');
    fixture.componentRef.setInput('stopping', true);
    fixture.detectChanges();
    expect(actor()).toBe('interrupted');
    expect(host.querySelector('.status')?.textContent).toContain('Stopping');
  });
  it('uses the golem’s glow for three thinking stones only during general work', () => {
    const fixture = render();
    const host: HTMLElement = fixture.nativeElement;
    const stones = () => host.querySelectorAll('.stone');
    fixture.componentRef.setInput('status', 'Checking the map');
    fixture.detectChanges();
    expect(stones()).toHaveLength(3);
    expect(host.querySelector('.stones')?.getAttribute('fill')).toBe(
      host.querySelector('.mark')?.getAttribute('fill'),
    );
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Checking the map');
    fixture.componentRef.setInput('compact', true);
    fixture.detectChanges();
    expect(stones()).toHaveLength(0);
    fixture.componentRef.setInput('compact', false);
    fixture.componentRef.setInput('source', 'delta');
    fixture.detectChanges();
    expect(stones()).toHaveLength(0);
    expect(host.querySelector('.finger')).not.toBeNull();
  });

  it('pairs the raised arm and distinct badges with the actual outcome', () => {
    const fixture = TestBed.createComponent(WorkActor);
    fixture.componentRef.setInput('botId', botId);
    const host: HTMLElement = fixture.nativeElement;
    for (const pose of ['approval', 'done', 'error', 'interrupted']) {
      fixture.componentRef.setInput('pose', pose);
      fixture.detectChanges();
      expect(host.querySelector('.signal')?.getAttribute('data-signal')).toBe(
        pose === 'interrupted' ? undefined : pose,
      );
      expect(!!host.querySelector('.elbow')).toBe(pose === 'approval');
    }
    fixture.componentRef.setInput('pose', 'approval');
    fixture.componentRef.setInput('compact', true);
    fixture.detectChanges();
    expect(host.querySelector('.signal, .elbow')).toBeNull();
  });

  it('keeps the identity and text but removes props in discreet mode', () => {
    const fixture = render();
    TestBed.inject(Preferences).discreetGolems.set(true);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('fauve-work-actor > svg')).toBeNull();
    expect(host.querySelector('fauve-bot-avatar')?.getAttribute('data-pose')).toBe('quiet');
    expect(host.textContent).toContain('Reading your message');
    TestBed.inject(Preferences).discreetGolems.set(false);
    fixture.detectChanges();
  });
  it('shows the status without a session prefix, and keeps the seconds', () => {
    const fixture = render();
    const host: HTMLElement = fixture.nativeElement;
    fixture.componentRef.setInput(
      'status',
      'Session: /ship are you aware of any free "autocomplete" for vim ?',
    );
    fixture.detectChanges();
    expect(host.querySelector('.status')?.textContent?.trim()).toBe(
      'are you aware of any free "autocomplete" for vim ?',
    );
    expect(host.querySelector('.elapsed')?.textContent?.trim()).toBe('3s');
    fixture.componentRef.setInput('status', 'Web search');
    fixture.detectChanges();
    expect(host.querySelector('.status')?.textContent?.trim()).toBe('Web search');
  });

  it('shows only the golem’s phrase, never the session title in front of it', () => {
    const fixture = render();
    const host: HTMLElement = fixture.nativeElement;
    const title = 'https://github.com/examples/fauve This repo should be renam…';
    fixture.componentRef.setInput('label', title);
    fixture.componentRef.setInput('status', `${title} · Handing off a task`);
    fixture.detectChanges();
    expect(host.querySelector('.status')?.textContent?.trim()).toBe('Handing off a task');
    expect(host.textContent).not.toContain('github.com');
  });
});
