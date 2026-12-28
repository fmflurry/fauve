import { describe, expect, it } from 'vitest';
import {
  ansiPalette,
  applySgr,
  parseAnsi,
  runStyle,
  stripAnsi,
} from '@/modules/bots/core/rules/ansi';

const esc = String.fromCharCode(27);

describe('ANSI colours of a tmux pane (ADR 0266)', () => {
  it('splits a line into runs of one style, carried to the next line', () => {
    const lines = parseAnsi(
      `${esc}[1;32mok${esc}[0m done\n${esc}[31mFAIL\nstill red${esc}[39m plain`,
    );
    expect(lines[0]).toEqual([
      { text: 'ok', style: expect.objectContaining({ fg: ansiPalette[2], bold: true }) },
      { text: ' done', style: expect.objectContaining({ fg: null, bold: false }) },
    ]);
    expect(lines[1]?.[0]?.style.fg).toBe(ansiPalette[1]);
    expect(lines[2]).toEqual([
      { text: 'still red', style: expect.objectContaining({ fg: ansiPalette[1] }) },
      { text: ' plain', style: expect.objectContaining({ fg: null }) },
    ]);
  });

  it('reads 256 colours and true colours, and ignores what it does not know', () => {
    const plain = applySgr(
      applySgr(
        applySgr(
          {
            fg: null,
            bg: null,
            bold: false,
            dim: false,
            italic: false,
            underline: false,
            inverse: false,
          },
          [38, 5, 196],
        ),
        [48, 2, 10, 20, 30],
      ),
      [58, 99],
    );
    expect(plain.fg).toBe('rgb(255, 0, 0)');
    expect(plain.bg).toBe('rgb(10, 20, 30)');
    expect(applySgr(plain, [38, 2, 999, 0, 0]).fg).toBeNull();
  });

  it('never draws an escape the gateway let through', () => {
    expect(parseAnsi(`a${esc}]0;title b`)).toEqual([
      [{ text: 'a]0;title b', style: expect.anything() }],
    ]);
    expect(stripAnsi(`${esc}[32mgreen${esc}[0m`)).toBe('green');
  });

  it('draws inverse with the view colours as defaults', () => {
    expect(
      runStyle({
        fg: '#fff',
        bg: null,
        bold: true,
        dim: false,
        italic: true,
        underline: true,
        inverse: true,
      }),
    ).toEqual({
      color: 'var(--term-bg)',
      'background-color': '#fff',
      'font-weight': '700',
      'font-style': 'italic',
      'text-decoration': 'underline',
    });
  });
});
