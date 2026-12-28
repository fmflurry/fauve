import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { messageMaxLength } from '@fauve/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { RoutineReply } from './routine-reply';

describe('RoutineReply', () => {
  const report = { name: 'Inbox', golem: 'Postman', output: 'One **letter**.' };
  const token = signal('paired');
  const server = signal('mini');
  const mascot = signal('jeff');
  const selected = signal('jeff');
  const send = vi.fn();
  const clearFilter = vi.fn();
  const sent = vi.fn();
  let reply: RoutineReply;

  beforeEach(() => {
    vi.resetAllMocks();
    token.set('paired');
    server.set('mini');
    mascot.set('jeff');
    selected.set('jeff');
    TestBed.configureTestingModule({
      providers: [
        RoutineReply,
        { provide: GatewayConnection, useValue: { token } },
        {
          provide: CompanionFacade,
          useValue: { server, id: mascot, face: () => ({ name: 'Jeff' }) },
        },
        { provide: BotsFacade, useValue: { selectedBotId: selected, send } },
        { provide: SessionsFacade, useValue: { clearFilter } },
      ],
    });
    reply = TestBed.inject(RoutineReply);
  });

  it('uses the main conversation, keeps a rejected edit and bypasses a pending chat quote', () => {
    reply.start(report);
    const edit = reply.active();
    expect(clearFilter).toHaveBeenCalled();
    expect(edit?.placeholder).toBe('Reply to Jeff');
    const message = { text: 'Read it.', attachments: [] };
    send.mockReturnValueOnce(false).mockReturnValueOnce(true);
    edit?.send(message, sent);
    expect(reply.active()).toBe(edit);
    expect(sent).not.toHaveBeenCalled();
    edit?.send(message, sent);
    expect(send).toHaveBeenCalledWith(
      '> Inbox · Postman · One letter.\n\nRead it.',
      undefined,
      false,
      undefined,
      message.attachments,
    );
    expect(sent).toHaveBeenCalledOnce();
    expect(reply.active()).toBeNull();
    edit?.send(message, sent);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([token, server, mascot, selected])(
    'discards a stale edit on an identity change (%#)',
    (identity) => {
      reply.start(report);
      const edit = reply.active();
      expect(edit).not.toBeNull();
      identity.set('other');
      edit?.send({ text: 'Stale', attachments: [] }, sent);
      expect(send).not.toHaveBeenCalled();
      expect(reply.active()).toBeNull();
    },
  );

  it('excludes form data and keeps mentions and markup out of the owner’s instructions', () => {
    send.mockReturnValue(true);
    reply.start({
      name: 'Inbox\n@card/project/test',
      golem: 'Inbox',
      output: [
        '@Ada [Read](https://example.test)',
        '```fauve-ui',
        '{"ui":[{"type":"text","text":"hidden"}]}',
        '```',
      ].join('\n'),
    });
    reply.active()?.send({ text: 'Check @Ada', attachments: [] }, sent);
    expect(send.mock.calls[0]?.[0]).toBe(
      '> Inbox ＠card/project/test · Inbox · ＠Ada Read\n\nCheck @Ada',
    );
  });

  it('reserves the message budget for the owner and never splits a surrogate pair', () => {
    send.mockReturnValue(true);
    reply.start({ ...report, name: '🌍' });
    const text = 'x'.repeat(messageMaxLength - 5);
    reply.active()?.send({ text, attachments: [] }, sent);
    expect(send.mock.calls[0]?.[0]).toBe(text);
  });
});
