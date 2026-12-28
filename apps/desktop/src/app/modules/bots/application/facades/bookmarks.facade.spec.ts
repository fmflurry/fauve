import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ChatMessage, MessageBookmark } from '@fauve/shared';
import { of, Subject, throwError } from 'rxjs';
import { ChannelChanges } from '../services/channel-changes';
import { PlaceRoute } from '../services/place-route';
import { InsightUseCase } from '../use-cases/insight.use-case';
import { BookmarksFacade } from './bookmarks.facade';
import { BotsFacade } from './bots.facade';
import { CompanionFacade } from './companion.facade';

describe('BookmarksFacade', () => {
  const saved = { messageId: 'message', savedAt: '2026-12-27T14:00:00.000Z', thread: null };
  const message: ChatMessage = {
    id: 'message',
    botId: 'moss',
    content: 'First',
    createdAt: saved.savedAt,
    role: 'user',
    screenshotId: null,
    sourceDeviceId: null,
  };
  const server = signal('home');
  const messages = signal([message]);
  const bookmarks = vi.fn(() => of<MessageBookmark[]>([]));
  let facade: BookmarksFacade;
  beforeEach(() => {
    bookmarks.mockReset();
    messages.set([message]);
    server.set('home');
    TestBed.configureTestingModule({
      providers: [
        BookmarksFacade,
        ChannelChanges,
        { provide: BotsFacade, useValue: { messages, historyStatus: signal('ready') } },
        { provide: CompanionFacade, useValue: { server, id: signal('moss') } },
        { provide: PlaceRoute, useValue: {} },
        { provide: InsightUseCase, useValue: { bookmarks } },
      ],
    });
    facade = TestBed.inject(BookmarksFacade);
    TestBed.tick();
  });

  it('keeps a removed bookmark out of the list and keeps its channel link on the message', () => {
    const thread = { id: 'one', title: 'Trip' };
    bookmarks.mockReturnValueOnce(of([{ ...saved, thread }]));
    facade.toggle('message');
    expect(bookmarks).toHaveBeenLastCalledWith('moss', { messageId: 'message', saved: true });
    expect(facade.saved()).toEqual([{ message, thread }]);
    bookmarks.mockReturnValueOnce(of([{ ...saved, savedAt: null, thread }]));
    facade.toggle('message');
    expect(bookmarks).toHaveBeenLastCalledWith('moss', { messageId: 'message', saved: false });
    expect(facade.saved()).toEqual([]);
    expect(facade.byId().get('message')?.thread).toEqual(thread);
    expect(facade.threadSources().get(thread.id)).toEqual(message);
  });

  it('ignores a late read after a write and drops a deleted message', () => {
    const read = new Subject<MessageBookmark[]>();
    bookmarks.mockReturnValueOnce(read).mockReturnValueOnce(of([saved]));
    facade.open();
    facade.toggle('message');
    read.next([]);
    expect(facade.hasSaved()).toBe(true);
    messages.set([]);
    expect(facade.saved()).toEqual([]);
    expect(facade.hasSaved()).toBe(false);
  });

  it('discards a pending save and closes the sheet on a server change', () => {
    const write = new Subject<MessageBookmark[]>();
    bookmarks.mockReturnValueOnce(write);
    facade.toggle('message');
    facade.open();
    expect(facade.saving()).toBe(true);
    server.set('other');
    TestBed.tick();
    write.next([saved]);
    expect(facade.saving()).toBe(false);
    expect(facade.dialog()).toBeNull();
    expect(facade.saved()).toEqual([]);
  });

  it('shows a failed write without claiming the message was saved', () => {
    bookmarks.mockReturnValueOnce(throwError(() => new Error('offline')));
    facade.toggle('message');
    expect(facade.saved()).toEqual([]);
    expect(facade.saving()).toBe(false);
    expect(facade.error()).toBeTruthy();
    expect(facade.dialog()).toBe('list');
    facade.load();
    expect(facade.error()).toBe('');
  });
});
