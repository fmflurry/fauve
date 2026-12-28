import { describe, expect, it } from 'vitest';
import { parseMessageList, visibleChatHistory } from './protocol.js';

const row = {
  id: '6f1c2a3b-4d5e-4f60-8a7b-8c9d0e1f2a3b',
  botId: '0b1c2d3e-4f50-4617-8829-3a4b5c6d7e8f',
  role: 'user',
  content: 'Hello',
  createdAt: '2026-11-27T10:00:00.000Z',
  sourceDeviceId: null,
  screenshotId: null,
};

describe('parseMessageList', () => {
  it('reads the messages of a transcript in order', () => {
    const second = { ...row, id: '7f1c2a3b-4d5e-4f60-8a7b-8c9d0e1f2a3b', role: 'assistant' };
    const parsed = parseMessageList({ messages: [row, second] });
    expect(parsed.success && parsed.data.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
  });

  it('reads an empty transcript', () => {
    expect(parseMessageList({ messages: [] })).toEqual({ success: true, data: [] });
  });

  it('refuses a body with no list or a broken row', () => {
    expect(parseMessageList({}).success).toBe(false);
    expect(parseMessageList({ messages: [{ ...row, content: '' }] }).success).toBe(false);
    expect(parseMessageList(null).success).toBe(false);
  });
});

describe('visibleChatHistory', () => {
  it('omits empty rows but keeps screenshots and files without a caption', () => {
    const empty = { ...row, role: 'assistant' as const, content: '' };
    const photo = { ...empty, screenshotId: row.id };
    const file = {
      ...empty,
      attachments: [
        {
          id: row.id,
          name: 'recipe.pdf',
          kind: 'file' as const,
          size: 12,
          token: '00000000000000000000000000000001',
        },
      ],
    };
    expect(visibleChatHistory([empty, photo, file])).toEqual([
      { ...photo, content: 'Image' },
      { ...file, content: 'File' },
    ]);
  });
});
