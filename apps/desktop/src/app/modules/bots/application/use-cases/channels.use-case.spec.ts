import { TestBed } from '@angular/core/testing';
import type { ChannelMessage, MessageReaction } from '@fauve/shared';
import { firstValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ChannelsUseCase } from '@/modules/bots/application/use-cases/channels.use-case';
import { ChannelsPort } from '@/modules/bots/core/ports/channels.port';

const at = '2026-12-02T10:00:00.000Z';

const message: ChannelMessage = {
  id: 'm1',
  channelId: 'c1',
  seq: 1,
  authorKind: 'golem',
  botId: 'g1',
  authorName: 'Builder',
  role: 'bearer',
  text: 'Two options',
  reactions: ['❤️'],
  status: 'done',
  createdAt: at,
  updatedAt: at,
};

function setup() {
  const port = {
    post: vi.fn(() => of(null)),
    stop: vi.fn(() => of(null)),
    react: vi.fn((_c: string, _m: string, reactions: readonly MessageReaction[]) =>
      of({ ...message, reactions: [...reactions] }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [ChannelsUseCase, { provide: ChannelsPort, useValue: port }],
  });
  return { useCase: TestBed.inject(ChannelsUseCase), port };
}

describe('ChannelsUseCase (ADR 0209)', () => {
  it("toggles one reaction on a channel message, as the 1:1 chat's rule does", async () => {
    const { useCase, port } = setup();
    await firstValueFrom(useCase.react(message, '👍'));
    expect(port.react).toHaveBeenLastCalledWith('c1', 'm1', ['❤️', '👍']);
    await firstValueFrom(useCase.react(message, '❤️'));
    expect(port.react).toHaveBeenLastCalledWith('c1', 'm1', []);
  });

  it('passes the reply to the port with the message', () => {
    const { useCase, port } = setup();
    useCase.post('c1', 'Yes', undefined, 'm1');
    expect(port.post).toHaveBeenCalledWith('c1', 'Yes', undefined, 'm1', undefined, undefined);
    useCase.post('c1', 'Now', undefined, undefined, 'id-1');
    expect(port.post).toHaveBeenLastCalledWith(
      'c1',
      'Now',
      undefined,
      undefined,
      'id-1',
      undefined,
    );
    const device = { kind: 'phone' as const, name: 'iPhone', os: 'iPhone', computerId: null };
    useCase.post('c1', 'Here', undefined, undefined, 'id-2', device);
    expect(port.post).toHaveBeenLastCalledWith('c1', 'Here', undefined, undefined, 'id-2', device);
  });

  it('stops one golem, or the whole turn with no golem (ADR 0217)', () => {
    const { useCase, port } = setup();
    useCase.stop('c1', 'g2');
    expect(port.stop).toHaveBeenLastCalledWith('c1', 'g2');
    useCase.stop('c1');
    expect(port.stop).toHaveBeenLastCalledWith('c1', undefined);
  });
});
