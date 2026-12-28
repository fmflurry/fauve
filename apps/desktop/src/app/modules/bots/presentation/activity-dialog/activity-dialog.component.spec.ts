import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ActivityItem, ActivityList, TmuxFrame, TmuxInputPart } from '@fauve/shared';
import { Subject, of, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityFacade } from '@/modules/bots/application/facades/activity.facade';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ActivityStore } from '@/modules/bots/application/store/activity.store';
import { ActivityUseCase } from '@/modules/bots/application/use-cases/activity.use-case';
import { activityHiddenKey } from '@/modules/bots/core/rules/activity-filter';
import { ActivityBadge } from '@/modules/bots/presentation/activity-badge/activity-badge.component';
import { ActivityEntry } from '@/modules/bots/presentation/activity-entry/activity-entry.component';
import { ActivityDialog } from '@/modules/bots/presentation/activity-dialog/activity-dialog.component';

const esc = String.fromCharCode(27);
const now = new Date().toISOString();

const tmux: ActivityItem = {
  id: 'tmux:$1@1',
  kind: 'tmux',
  botId: 'a',
  label: 'golem-build',
  state: 'running',
  startedAt: now,
  endedAt: null,
  lastOutputAt: now,
  exitCode: null,
  lastLine: 'Tests 12 passed',
  tmux: { name: 'golem-build', windows: 1, attached: false, mappedBy: 'tool-call' },
};
const job: ActivityItem = {
  id: 'job:a:4242:1',
  kind: 'job',
  botId: 'a',
  label: 'pnpm test',
  state: 'ended',
  startedAt: now,
  endedAt: now,
  lastOutputAt: null,
  exitCode: 1,
  lastLine: 'Tests 3 failed',
  job: { command: 'pnpm test', pid: 4242, outputTail: 'Tests 3 failed', signal: null },
};
const queued: ActivityItem = {
  id: 'queued:b:1:0',
  kind: 'queued',
  botId: 'b',
  label: 'Routine: Nightly',
  state: 'waiting',
  startedAt: now,
  endedAt: null,
  lastOutputAt: null,
  exitCode: null,
  lastLine: null,
  queued: { run: 'routine', position: 1, reason: 'Waits for Atlas to finish its current turn' },
};

const cloudId = 'session_01EXtVQXVt3mzXhH5t3BDduH';
const cloud: ActivityItem = {
  id: `cloud:${cloudId}`,
  kind: 'cloud',
  botId: 'a',
  label: 'Fix the flaky upload test',
  state: 'unknown',
  startedAt: now,
  endedAt: null,
  lastOutputAt: null,
  exitCode: null,
  lastLine: 'PR #9 open · fix: flaky upload',
  cloud: {
    sessionId: cloudId,
    repo: 'examples/fauve',
    status: 'unknown',
    pr: {
      number: 9,
      url: 'https://github.com/examples/fauve/pull/9',
      state: 'open',
      title: 'fix: flaky upload',
    },
  },
};

class FakeActivity {
  lists = 0;
  lives: string[] = [];
  reply = new Subject<ActivityList>();
  frames = new Subject<TmuxFrame>();
  list(): Observable<ActivityList> {
    this.lists += 1;
    return this.reply;
  }
  live(itemId: string): Observable<TmuxFrame> {
    this.lives.push(itemId);
    return this.frames;
  }
  sent: { itemId: string; input: readonly TmuxInputPart[] }[] = [];
  send(itemId: string, input: readonly TmuxInputPart[]): Observable<void> {
    this.sent.push({ itemId, input });
    return of(undefined);
  }
}

function setup() {
  const useCase = new FakeActivity();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: BotsFacade,
        useValue: {
          bots: signal([
            { id: 'a', name: 'Nimbus' },
            { id: 'b', name: 'Atlas' },
          ]),
        },
      },
    ],
  });
  for (const component of [ActivityBadge, ActivityDialog, ActivityEntry]) {
    TestBed.overrideComponent(component, {
      set: { providers: [ActivityFacade, { provide: ActivityUseCase, useValue: useCase }] },
    });
  }
  return useCase;
}

function answer(useCase: FakeActivity, items: ActivityItem[]): void {
  useCase.reply.next({ items, at: new Date().toISOString(), tmux: true });
  useCase.reply.complete();
  useCase.reply = new Subject<ActivityList>();
}

async function openDialog(scope: string[] | null) {
  const useCase = setup();
  const fixture = TestBed.createComponent(ActivityDialog);
  fixture.componentRef.setInput('scope', scope);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, useCase, host: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  vi.useRealTimers();
  TestBed.inject(ActivityStore).clear('COUNTS');
  localStorage.removeItem(activityHiddenKey);
});

const settleSteer = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60));

describe('ActivityBadge', () => {
  it('shows nothing while the golem is idle, and a pulsing count once it runs work', () => {
    setup();
    const fixture = TestBed.createComponent(ActivityBadge);
    fixture.componentRef.setInput('botIds', ['a']);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[data-activity-badge]')).toBeNull();
    TestBed.inject(ActivityStore).update('COUNTS', {
      data: { type: 'activity.changed', golems: [{ botId: 'a', running: 2 }], other: 0 },
    });
    fixture.detectChanges();
    const badge = host.querySelector<HTMLButtonElement>('[data-activity-badge]');
    expect(badge?.textContent?.trim()).toBe('2 running');
    fixture.componentRef.setInput('compact', true);
    fixture.detectChanges();
    expect(badge?.textContent?.trim()).toBe('2');
    expect(badge?.getAttribute('aria-label')).toBe(
      'Nimbus: 2 background tasks running. Open activity',
    );
    badge?.click();
    fixture.detectChanges();
    expect(host.querySelector('[data-activity-dialog]')).not.toBeNull();
  });
});

describe('ActivityDialog', () => {
  it('reads the list only while open: a skeleton, then the rows, then no more reads once closed', async () => {
    vi.useFakeTimers();
    const { fixture, useCase, host } = await openDialog(null);
    expect(useCase.lists).toBe(1);
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    answer(useCase, [tmux, job, queued]);
    fixture.detectChanges();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(3);
    expect([...host.querySelectorAll('.group-title')].map((el) => el.textContent?.trim())).toEqual([
      'Nimbus',
      'Atlas',
    ]);
    const ended = host.querySelector('[data-state="ended"][role="option"]');
    expect(ended?.textContent).toContain('exit 1');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(useCase.lists).toBe(2);
    answer(useCase, [tmux, job, queued]);
    fixture.componentInstance.close();
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(useCase.lists).toBe(2);
    fixture.destroy();
  });

  it('designs its empty state', async () => {
    const { fixture, useCase, host } = await openDialog(['a']);
    answer(useCase, []);
    fixture.detectChanges();
    expect(host.querySelector('[data-activity-empty]')?.textContent).toContain(
      'Nothing runs in the background',
    );
  });

  it('keeps a golem’s own work, and shows every golem’s on request', async () => {
    const { fixture, useCase, host } = await openDialog(['a']);
    answer(useCase, [tmux, job, queued]);
    fixture.detectChanges();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
    host.querySelector<HTMLButtonElement>('[data-scope="all"]')?.click();
    fixture.detectChanges();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(3);
  });

  it('moves with the arrow keys, and shows each item’s detail', async () => {
    const { fixture, useCase, host } = await openDialog(null);
    answer(useCase, [tmux, job, queued]);
    fixture.detectChanges();
    expect(host.querySelector('h3')?.textContent).toBe('golem-build');
    const listbox = host.querySelector<HTMLElement>('[role="listbox"]');
    listbox?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();
    expect(host.querySelector('h3')?.textContent).toBe('pnpm test');
    expect(host.querySelector('.facts')?.textContent).toContain('4242');
    expect(host.querySelector('.tail')?.textContent).toContain('Tests 3 failed');
    expect(listbox?.getAttribute('aria-activedescendant')).toContain('job_a_4242_1');
    listbox?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();
    expect(host.querySelector('.facts')?.textContent).toContain(
      'Waits for Atlas to finish its current turn',
    );
  });

  it('follows the selected agent into its read-only tmux pane', async () => {
    vi.useFakeTimers();
    const { fixture, useCase, host } = await openDialog(null);
    answer(useCase, [{ ...tmux, id: 'agent:task', kind: 'agent', tmux: undefined }]);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(3000);
    answer(useCase, [{ ...tmux, tmux: { ...tmux.tmux!, turnId: 'task' } }]);
    fixture.detectChanges();
    expect(useCase.lives).toEqual([tmux.id]);
    expect(host.querySelector('[data-copy-attach]')).not.toBeNull();
    expect(host.querySelector('[data-steer-mode="steering"]')).toBeNull();
    expect(fixture.componentInstance.steerable()).toBe(false);
  });

  it('streams a tmux pane with its colours, read-only, and pauses when scrolled up', async () => {
    const { fixture, useCase, host } = await openDialog(null);
    answer(useCase, [tmux]);
    fixture.detectChanges();
    expect(useCase.lives).toEqual(['tmux:$1@1']);
    useCase.frames.next({
      type: 'frame',
      text: `$ pnpm test\n${esc}[32mTests 12 passed${esc}[0m`,
      at: now,
      truncated: false,
    });
    fixture.detectChanges();
    await fixture.whenStable();
    const screen = host.querySelector<HTMLElement>('[data-activity-terminal]');
    expect(screen?.textContent).toContain('Tests 12 passed');
    const green = [...(screen?.querySelectorAll('.line > span') ?? [])].find(
      (span) => span.textContent === 'Tests 12 passed',
    );
    expect(green?.getAttribute('style')).toContain('color');
    expect(
      host.querySelector('[data-activity-dialog] input, [data-activity-dialog] textarea'),
    ).toBeNull();
    expect(host.querySelector('.facts code')?.textContent).toBe('tmux attach -t golem-build');
    Object.defineProperty(screen, 'scrollHeight', { value: 2_000, configurable: true });
    Object.defineProperty(screen, 'clientHeight', { value: 200, configurable: true });
    if (screen !== null) {
      screen.scrollTop = 100;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      screen.dispatchEvent(new Event('scroll'));
    }
    fixture.detectChanges();
    expect(host.querySelector('[data-jump-live]')).not.toBeNull();
    expect(host.textContent).toContain('Paused');
    host.querySelector<HTMLButtonElement>('[data-jump-live]')?.click();
    fixture.detectChanges();
    expect(host.querySelector('[data-jump-live]')).toBeNull();
    useCase.frames.next({ type: 'ended', at: now });
    fixture.detectChanges();
    expect(host.textContent).toContain('Session ended');
  });

  it('shows a cloud session under its golem: claude.ai link, teleport command, PR, no live pane', async () => {
    const { fixture, useCase, host } = await openDialog(null);
    answer(useCase, [cloud]);
    fixture.detectChanges();
    await fixture.whenStable();
    const row = host.querySelector(`[data-activity-row="cloud:${cloudId}"]`);
    expect(row?.querySelector('[data-kind="cloud"] svg')).not.toBeNull();
    expect(row?.textContent).toContain('Claude Code cloud');
    expect(row?.textContent).toContain('Status unknown');
    expect(row?.textContent).toMatch(/Started \d\d:\d\d/);
    expect(host.querySelector('.group-title')?.textContent).toBe('Nimbus');
    fixture.componentInstance.select(cloud);
    fixture.detectChanges();
    expect(useCase.lives).toEqual([]);
    expect(host.querySelector('[data-activity-terminal]')).toBeNull();
    const open = host.querySelector<HTMLAnchorElement>('[data-open-cloud]');
    expect(open?.href).toBe(`https://claude.ai/code/${cloudId}`);
    expect(open?.target).toBe('_blank');
    expect(open?.rel).toContain('noopener');
    expect(host.querySelector('[data-cloud-pr] a')?.getAttribute('href')).toBe(
      'https://github.com/examples/fauve/pull/9',
    );
    expect(host.querySelector('[data-cloud-status]')?.textContent).toContain('Status unknown');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    host.querySelector<HTMLButtonElement>('[data-copy-teleport]')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith(`claude --teleport ${cloudId}`);
    expect(host.querySelector('[data-copy-teleport]')?.textContent).toContain('Copied');
  });

  it('closes on Esc', async () => {
    const { fixture, useCase, host } = await openDialog(null);
    answer(useCase, [tmux]);
    fixture.detectChanges();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    host.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('ActivityEntry (ADR 0267)', () => {
  it('shows no counter and a still wave with idle sessions only, a count and a moving wave while work runs', () => {
    setup();
    const fixture = TestBed.createComponent(ActivityEntry);
    const store = TestBed.inject(ActivityStore);
    store.update('COUNTS', { data: { type: 'activity.changed', golems: [], other: 0 } });
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const trigger = host.querySelector<HTMLElement>('[data-activity-entry]');
    expect(trigger).not.toBeNull();
    expect(host.querySelector('[data-activity-count]')).toBeNull();
    expect(trigger?.dataset['working']).toBe('false');
    expect(trigger?.classList.contains('working')).toBe(false);
    expect(trigger?.getAttribute('aria-label')).toBe('Activity');

    store.update('COUNTS', {
      data: { type: 'activity.changed', golems: [{ botId: 'a', running: 1 }], other: 1 },
    });
    fixture.detectChanges();
    expect(host.querySelector('[data-activity-count]')?.textContent?.trim()).toBe('2');
    expect(trigger?.dataset['working']).toBe('true');
    expect(trigger?.classList.contains('working')).toBe(true);
    expect(trigger?.getAttribute('aria-label')).toBe('Activity, 2 running');
  });
});

describe('ActivityDialog golem filter (ADR 0267)', () => {
  const other: ActivityItem = {
    ...tmux,
    id: 'tmux:$7@1',
    botId: null,
    label: 'camille-logs',
    tmux: { name: 'camille-logs', windows: 1, attached: true, mappedBy: 'none' },
  };

  it('lists each golem as a capsule, Other too, and hides a golem’s work on a tap, kept on the device', async () => {
    const { fixture, useCase, host } = await openDialog(null);
    answer(useCase, [tmux, job, queued, other]);
    fixture.detectChanges();
    const capsules = [...host.querySelectorAll<HTMLButtonElement>('[data-golem-filter]')];
    expect(capsules.map((el) => el.dataset['golemFilter'])).toEqual(['a', 'b', 'other']);
    expect(
      capsules.map(
        (el) =>
          `${el.querySelector('.name')?.textContent} ${el.querySelector('.count')?.textContent}`,
      ),
    ).toEqual(['Nimbus 2', 'Atlas 1', 'Other 1']);
    expect(capsules[0]?.style.getPropertyValue('--bot-edge')).not.toBe('');
    expect(capsules[0]?.querySelector('fauve-bot-avatar')).not.toBeNull();
    expect(capsules.every((el) => el.getAttribute('aria-pressed') === 'true')).toBe(true);
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(4);

    capsules[1]?.click();
    fixture.detectChanges();
    expect(capsules[1]?.getAttribute('aria-pressed')).toBe('false');
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(3);
    expect(host.querySelector('[data-activity-row="queued:b:1:0"]')).toBeNull();
    host.querySelector<HTMLButtonElement>('[data-golem-filter="other"]')?.click();
    fixture.detectChanges();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem(activityHiddenKey) ?? '[]')).toEqual(['', 'b']);

    host.querySelector<HTMLButtonElement>('[data-filter-all]')?.click();
    fixture.detectChanges();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(4);
    expect(localStorage.getItem(activityHiddenKey)).toBe('[]');
  });

  it('opens with the stored choice, and says so when every golem is hidden', async () => {
    localStorage.setItem(activityHiddenKey, '["a","b"]');
    const { fixture, useCase, host } = await openDialog(null);
    answer(useCase, [tmux, job, queued]);
    fixture.detectChanges();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(host.querySelector('[data-activity-filtered]')?.textContent).toContain(
      'Every agent here is hidden',
    );
    expect(host.querySelectorAll('[data-golem-filter]')).toHaveLength(2);
  });

  it('shows no filter on one golem’s own badge, and all of its work', async () => {
    localStorage.setItem(activityHiddenKey, '["a"]');
    const { fixture, useCase, host } = await openDialog(['a']);
    answer(useCase, [tmux, job, queued]);
    fixture.detectChanges();
    expect(host.querySelector('[data-activity-filter]')).toBeNull();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  });
});

describe('ActivityDialog steering (ADR 0267)', () => {
  async function steerable(item: ActivityItem = tmux) {
    const opened = await openDialog(null);
    answer(opened.useCase, [item]);
    opened.fixture.detectChanges();
    await opened.fixture.whenStable();
    return opened;
  }

  it('is read-only until Steering is on, then sends keys, text, and pastes in order', async () => {
    const { fixture, useCase, host } = await steerable();
    const readOnly = host.querySelector<HTMLButtonElement>('[data-steer-mode="read-only"]');
    const steering = host.querySelector<HTMLButtonElement>('[data-steer-mode="steering"]');
    expect(readOnly?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-steer-input]')).toBeNull();
    expect(host.textContent).toContain('Live · read-only');

    steering?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(steering?.getAttribute('aria-pressed')).toBe('true');
    const field = host.querySelector<HTMLTextAreaElement>('[data-steer-input]');
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
    fixture.detectChanges();
    expect(host.querySelector('.frame')?.classList.contains('focused')).toBe(true);
    expect(host.querySelector('[data-steer-foot]')?.textContent).toContain('Steering');

    const key = (init: KeyboardEventInit): void => {
      field?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
      );
    };
    if (field !== null) {
      field.value = 'ls';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    key({ key: 'Enter' });
    key({ key: 'ArrowUp' });
    key({ key: 'Tab', shiftKey: true });
    key({ key: 'c', ctrlKey: true });
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: () => 'line one\nline two' },
    });
    field?.dispatchEvent(paste);
    await settleSteer();
    expect(useCase.sent).toEqual([
      {
        itemId: 'tmux:$1@1',
        input: [
          { type: 'text', text: 'ls' },
          { type: 'key', key: 'Enter' },
          { type: 'key', key: 'Up' },
          { type: 'key', key: 'BTab' },
          { type: 'key', key: 'C-c' },
          { type: 'paste', text: 'line one\nline two' },
        ],
      },
    ]);
    expect(field?.value).toBe('');
  });

  it('sends Esc to the session instead of closing, and Shift+Esc goes back to read-only', async () => {
    const { fixture, useCase, host } = await steerable();
    host.querySelector<HTMLButtonElement>('[data-steer-mode="steering"]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    const field = host.querySelector<HTMLTextAreaElement>('[data-steer-input]');
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    field?.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    host.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(closed).not.toHaveBeenCalled();
    await settleSteer();
    expect(useCase.sent.at(-1)?.input).toEqual([{ type: 'key', key: 'Escape' }]);

    field?.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    fixture.detectChanges();
    expect(host.querySelector('[data-steer-input]')).toBeNull();
    expect(host.querySelector('[data-steer-mode="read-only"]')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(useCase.sent).toHaveLength(1);
  });

  it('steers an idle session, never a starting or ended one', async () => {
    const idle = await steerable({ ...tmux, state: 'idle' });
    expect(
      idle.host.querySelector<HTMLButtonElement>('[data-steer-mode="steering"]')?.disabled,
    ).toBe(false);
    idle.fixture.destroy();
    TestBed.resetTestingModule();

    const starting = await steerable({ ...tmux, state: 'detected' });
    expect(
      starting.host.querySelector<HTMLButtonElement>('[data-steer-mode="steering"]')?.disabled,
    ).toBe(true);
    starting.fixture.destroy();
    TestBed.resetTestingModule();

    const ended = await steerable({ ...tmux, state: 'ended', endedAt: now, exitCode: 0 });
    expect(ended.host.querySelector('[data-steer-mode]')).toBeNull();
    expect(ended.host.querySelector('[data-steer-input]')).toBeNull();
  });

  it('leaves steering once the session ends', async () => {
    const { fixture, useCase, host } = await steerable();
    host.querySelector<HTMLButtonElement>('[data-steer-mode="steering"]')?.click();
    fixture.detectChanges();
    expect(host.querySelector('[data-steer-input]')).not.toBeNull();
    TestBed.inject(ActivityStore).update('COUNTS', {
      data: { type: 'activity.changed', golems: [], other: 0 },
    });
    fixture.detectChanges();
    answer(useCase, [{ ...tmux, state: 'ended', endedAt: now, exitCode: 0 }]);
    fixture.detectChanges();
    expect(fixture.componentInstance.steering()).toBe(false);
    expect(host.querySelector('[data-steer-input]')).toBeNull();
  });
});
