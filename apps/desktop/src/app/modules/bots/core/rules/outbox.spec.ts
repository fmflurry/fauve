import {
  carriesPayload,
  needsConfirm,
  outboxCap,
  parseOutbox,
  saveOutbox,
  splitPayload,
  fileMark,
} from '@/modules/bots/core/rules/outbox';

const row = {
  id: 'e1',
  botId: 'b1',
  content: 'hi',
  createdAt: '2026-11-08T10:00:00.000Z',
};

describe('parseOutbox', () => {
  it('reads nothing from missing, broken, or non-array storage', () => {
    expect(parseOutbox(null)).toEqual([]);
    expect(parseOutbox('{not json')).toEqual([]);
    expect(parseOutbox('{"id":"e1"}')).toEqual([]);
  });

  it('drops rows that are not entries and keeps a string replyToId only', () => {
    const raw = JSON.stringify([
      row,
      null,
      'text',
      { ...row, id: 2 },
      { ...row, id: 'e3', content: undefined },
      { ...row, id: 'e4', replyToId: 'm1' },
      { ...row, id: 'e5', replyToId: 5 },
      { ...row, id: 'e6', stored: true },
      { ...row, id: 'e7', stored: 'yes' },
      { ...row, id: 'e8', sessionId: 'new' },
      { ...row, id: 'e9', sessionId: 9 },
    ]);
    expect(parseOutbox(raw)).toEqual([
      row,
      { ...row, id: 'e4', replyToId: 'm1' },
      { ...row, id: 'e5' },
      { ...row, id: 'e6', stored: true },
      { ...row, id: 'e7' },
      { ...row, id: 'e8', sessionId: 'new' },
      { ...row, id: 'e9' },
    ]);
  });

  it('keeps the call identity while a spoken follow-up waits in the outbox', () => {
    const spoken = { ...row, voiceCallId: crypto.randomUUID() };
    expect(parseOutbox(JSON.stringify([spoken]))).toEqual([spoken]);
  });

  it('keeps the call link of a written follow-up without serializing call excerpts', () => {
    const written = { ...row, followUpCallId: crypto.randomUUID() };
    expect(
      parseOutbox(
        JSON.stringify([{ ...written, interrupted: [{ role: 'user', text: 'Previous words' }] }]),
      ),
    ).toEqual([written]);
  });

  it('keeps what was open beside the companion, and drops what is not a place', () => {
    const viewing = { kind: 'boards', id: 'web' };
    const raw = JSON.stringify([
      { ...row, viewing },
      { ...row, id: 'e2', viewing: { kind: 'secrets', id: 'x' } },
    ]);
    expect(parseOutbox(raw)).toEqual([
      { ...row, viewing },
      { ...row, id: 'e2' },
    ]);
  });

  it('keeps at most the limit and ignores oversized storage', () => {
    const many = Array.from({ length: outboxCap + 5 }, (_, index) => ({
      ...row,
      id: `e${index}`,
    }));
    expect(parseOutbox(JSON.stringify(many))).toHaveLength(outboxCap);
    expect(parseOutbox(JSON.stringify([{ ...row, content: 'x'.repeat(1_000_001) }]))).toEqual([]);
  });
});

describe('needsConfirm', () => {
  it('holds back commands and lets plain text go', () => {
    expect(needsConfirm({ ...row, content: '  /do write_file a hi' })).toBe(true);
    expect(needsConfirm({ ...row, content: 'In local run the tests' })).toBe(true);
    expect(needsConfirm({ ...row, content: 'what does /do mean?' })).toBe(false);
  });
});

describe('queued images and files', () => {
  const file = { name: 'notes.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0=' };

  it('splits the bytes from an entry and leaves a mark in their place', () => {
    expect(splitPayload(row)).toEqual({ entry: row, payload: null });
    expect(splitPayload({ ...row, screenshotPng: 'cG5n' })).toEqual({
      entry: { ...row, image: true },
      payload: { screenshotPng: 'cG5n' },
    });
    expect(splitPayload({ ...row, attachments: [file] })).toEqual({
      entry: { ...row, file: 'notes.pdf' },
      payload: { attachments: [file] },
    });
    const two = { ...file, name: 'b.csv' };
    expect(splitPayload({ ...row, attachments: [file, two] })).toEqual({
      entry: { ...row, file: 'notes.pdf, b.csv' },
      payload: { attachments: [file, two] },
    });
    expect(
      fileMark(Array.from({ length: 10 }, () => ({ ...file, name: 'x'.repeat(80) }))),
    ).toHaveLength(255);
    expect(carriesPayload({ ...row, image: true })).toBe(true);
    expect(carriesPayload({ ...row, file: 'notes.pdf' })).toBe(true);
    expect(carriesPayload(row)).toBe(false);
  });

  it('reads the marks back, and only well-formed ones', () => {
    const raw = JSON.stringify([
      { ...row, id: 'i1', image: true },
      { ...row, id: 'i2', image: 'yes' },
      { ...row, id: 'f1', file: 'notes.pdf' },
      { ...row, id: 'f2', file: '' },
      { ...row, id: 'f3', file: 'x'.repeat(256) },
      { ...row, id: 'b1', screenshotPng: 'cG5n', attachments: [file] },
    ]);
    expect(parseOutbox(raw)).toEqual([
      { ...row, id: 'i1', image: true },
      { ...row, id: 'i2' },
      { ...row, id: 'f1', file: 'notes.pdf' },
      { ...row, id: 'f2' },
      { ...row, id: 'f3' },
      { ...row, id: 'b1' },
    ]);
  });

  it('never writes the bytes to storage', () => {
    localStorage.clear();
    expect(
      saveOutbox(null, [
        { ...row, screenshotPng: 'cG5n' },
        { ...row, id: 'e2', attachments: [file] },
      ]),
    ).toBe(true);
    const stored = localStorage.getItem('fauve.outbox.none') ?? '';
    expect(stored).not.toContain('cG5n');
    expect(stored).not.toContain('JVBERi0=');
    expect(parseOutbox(stored)).toEqual([
      { ...row, image: true },
      { ...row, id: 'e2', file: 'notes.pdf' },
    ]);
  });
});
