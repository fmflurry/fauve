import type { ChatMessage } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { emptyTranscript, runningPreview, startTurn } from './chat-turn';

const row = (role: 'user' | 'assistant', content: string): ChatMessage =>
  ({
    id: crypto.randomUUID(),
    botId: 'b1',
    role,
    content,
    createdAt: '2026-11-28T20:00:00.000Z',
  }) as ChatMessage;

describe('runningPreview', () => {
  it('names nothing while no turn runs', () => {
    expect(runningPreview(emptyTranscript)).toBeNull();
  });

  it('names the message being answered, on one line', () => {
    const state = startTurn(emptyTranscript, 'r1', 'Summarise\n\n  this   page');
    expect(runningPreview(state)).toBe('Summarise this page');
  });

  it('names the stored message once the gateway took it, and cuts a long one', () => {
    const long = 'a'.repeat(120);
    const state = {
      ...startTurn(emptyTranscript, 'r1', long),
      pending: null,
      messages: [row('user', 'old one'), row('assistant', 'done'), row('user', long)],
    };
    expect(runningPreview(state)).toBe(`${'a'.repeat(79)}…`);
  });
});
