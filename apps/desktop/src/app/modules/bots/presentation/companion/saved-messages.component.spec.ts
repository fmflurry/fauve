import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ChatMessage } from '@fauve/shared';
import { BookmarksFacade } from '../../application/facades/bookmarks.facade';
import { CompanionFacade } from '../../application/facades/companion.facade';
import { MessageThreadFacade } from '../../application/facades/message-thread.facade';
import { SavedMessages } from './saved-messages.component';

it('resets the thread title when another saved message has the same preview', () => {
  const first: ChatMessage = {
    id: 'one',
    botId: 'moss',
    content: 'Compare routes',
    role: 'user',
    createdAt: '2026-12-27T14:00:00.000Z',
    sourceDeviceId: null,
    screenshotId: null,
  };
  const dialog = signal<ChatMessage | 'list'>(first);
  const marks = {
    dialog,
    saving: signal(false),
    error: signal(''),
    saved: signal([{ message: first }, { message: { ...first, id: 'two' } }]),
  };
  TestBed.overrideComponent(SavedMessages, {
    set: {
      providers: [
        { provide: BookmarksFacade, useValue: marks },
        { provide: CompanionFacade, useValue: { golem: signal({ name: 'Moss' }) } },
        { provide: MessageThreadFacade, useValue: { busy: signal(false), failure: signal('') } },
      ],
    },
  });
  const fixture = TestBed.createComponent(SavedMessages);
  const root: HTMLElement = fixture.nativeElement;
  fixture.detectChanges();
  const field = root.querySelector('input');
  if (!field) throw new Error('Missing thread name');
  field.value = 'First trip';
  field.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  dialog.set('list');
  fixture.detectChanges();
  dialog.set({ ...first, id: 'two' });
  fixture.detectChanges();
  expect(root.querySelector('input')?.value).toBe(first.content);
});
