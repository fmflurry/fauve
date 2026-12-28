import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { BackupState } from '@fauve/shared';
import { type Observable, of, throwError } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BackupsFacade } from '@/modules/bots/application/facades/backups.facade';
import { BackupsUseCase } from '@/modules/bots/application/use-cases/backups.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BackupsSection } from '@/modules/bots/presentation/backups-section/backups-section.component';

const one = {
  id: 'manual-1',
  kind: 'manual' as const,
  createdAt: '2026-12-22T10:00:00.000Z',
  bytes: 2_500_000,
};

const base: BackupState = {
  backups: [one],
  folder: '/data/backups',
  automatic: true,
  running: false,
  error: null,
  restoring: null,
};

describe('BackupsSection', () => {
  let state: BackupState;
  let read: () => Observable<BackupState>;
  const calls: string[] = [];
  let fixture: ComponentFixture<BackupsSection>;

  const show = (): HTMLElement => {
    TestBed.configureTestingModule({
      providers: [
        BackupsFacade,
        { provide: GatewayConnection, useValue: { activeId: signal('home') } },
        {
          provide: BackupsUseCase,
          useValue: {
            read: () => read(),
            create: () => of({ ...state, running: true }),
            remove: (id: string) => {
              calls.push(`remove ${id}`);
              return of({ ...state, backups: [] });
            },
            restore: (id: string) => {
              calls.push(`restore ${id}`);
              return of({ ...state, restoring: id });
            },
            cancelRestore: () => of(state),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(BackupsSection);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };
  const press = (root: HTMLElement, label: string): void => {
    const button = [...root.querySelectorAll('button')].find((entry) =>
      (entry.getAttribute('aria-label') ?? entry.textContent ?? '').trim().startsWith(label),
    );
    expect(button, label).toBeDefined();
    button?.click();
    fixture.detectChanges();
  };

  beforeEach(() => {
    calls.length = 0;
    state = base;
    read = () => of(state);
  });

  it('restores only after a confirmation, then can be cancelled', () => {
    const root = show();
    expect(root.textContent).toContain('2.5 MB');
    press(root, 'Restore the backup');
    expect(calls).toEqual([]);
    press(root, 'Restore at next restart');
    expect(calls).toEqual(['restore manual-1']);
    expect(root.textContent).toContain('Restart the server to go back');
    press(root, 'Cancel the restore');
    expect(root.textContent).not.toContain('Restart the server to go back');
  });

  it('deletes only after a confirmation', () => {
    const root = show();
    press(root, 'Delete the backup');
    expect(calls).toEqual([]);
    const confirm = [...root.querySelectorAll<HTMLButtonElement>('.dialog button')].find(
      (entry) => entry.textContent?.trim() === 'Delete',
    );
    confirm?.click();
    fixture.detectChanges();
    expect(calls).toEqual(['remove manual-1']);
    expect(root.textContent).toContain('No backup yet.');
  });

  it('follows a running backup until it ends', () => {
    vi.useFakeTimers();
    const root = show();
    press(root, 'Back up now');
    expect(root.textContent).toContain('Backing up…');
    vi.advanceTimersByTime(1_600);
    fixture.detectChanges();
    expect(root.textContent).toContain('Back up now');
    vi.useRealTimers();
  });

  it('keeps following a running backup after a failed check', () => {
    vi.useFakeTimers();
    const root = show();
    press(root, 'Back up now');
    read = () => throwError(() => new Error('Offline'));
    vi.advanceTimersByTime(1_600);
    fixture.detectChanges();
    expect(root.textContent).toContain('Offline');
    read = () => of(state);
    vi.advanceTimersByTime(1_600);
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Backing up…');
    vi.useRealTimers();
  });

  it('tells a member that the owner manages backups', () => {
    read = () => throwError(() => new GatewayRequestError('forbidden', 'No'));
    const root = show();
    expect(root.textContent).toContain("Only this server's owner manages backups.");
    expect(root.querySelector('button')).toBeNull();
  });
});
