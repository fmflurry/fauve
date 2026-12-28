import { workingStatusText } from '@/modules/bots/core/rules/working-status';

describe('workingStatusText', () => {
  it('drops a Session tag in front of the text', () => {
    expect(workingStatusText('Session: are you aware of any free "autocomplete" for vim ?')).toBe(
      'are you aware of any free "autocomplete" for vim ?',
    );
    expect(workingStatusText('session — Web search')).toBe('Web search');
  });

  it('drops a slash command the message started with', () => {
    expect(workingStatusText('/ship In the Fauve chat UI')).toBe('In the Fauve chat UI');
    expect(workingStatusText('/plugin:skill fix the board')).toBe('fix the board');
  });

  it('drops several prefixes in a row', () => {
    expect(workingStatusText('Session: /ship remove the prefix')).toBe('remove the prefix');
  });

  it('keeps a status with no prefix as it is', () => {
    expect(workingStatusText('Web search')).toBe('Web search');
    expect(workingStatusText('Reading /etc/hosts')).toBe('Reading /etc/hosts');
    expect(workingStatusText('Sessions overview')).toBe('Sessions overview');
    expect(workingStatusText('/usr/bin is full')).toBe('/usr/bin is full');
  });

  it('drops the session title or the owner message joined in front of the phrase', () => {
    const title = 'https://github.com/examples/fauve This repo should be renam…';
    expect(workingStatusText(`${title} · Handing off a task`, title)).toBe('Handing off a task');
    expect(
      workingStatusText(
        'https://github.com/examples/fauve This repo should be renamed fauve · Handing off a task',
        title,
      ),
    ).toBe('Handing off a task');
    expect(workingStatusText(`Session: ${title} · Reading a file`, title)).toBe('Reading a file');
    expect(workingStatusText('Handing off a task', title)).toBe('Handing off a task');
  });

  it('keeps a status that is only a prefix, so the row never goes blank', () => {
    expect(workingStatusText('/ship')).toBe('/ship');
    expect(workingStatusText('Session:')).toBe('Session:');
    expect(workingStatusText('Fix CI on #229', 'Fix CI on #229')).toBe('Fix CI on #229');
  });
});
