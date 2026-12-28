import { beside } from '@/modules/bots/core/rules/beside';

const room = { width: 1000, height: 800 };
const panel = { width: 300, height: 400 };

describe('a panel beside a box', () => {
  it('stands at the right of the box, level with its top', () => {
    const box = { left: 100, top: 120, right: 300, bottom: 200 };
    expect(beside(box, panel, room)).toEqual({ left: 314, top: 120 });
  });

  it('goes to the left when the right has no room', () => {
    const box = { left: 700, top: 120, right: 900, bottom: 200 };
    expect(beside(box, panel, room)).toEqual({ left: 386, top: 120 });
  });

  it('stays in the window when neither side has room', () => {
    const low = { left: 20, top: 700, right: 380, bottom: 780 };
    expect(beside(low, panel, { width: 400, height: 800 })).toEqual({ left: 12, top: 388 });
    const above = { left: 0, top: -50, right: 10, bottom: 0 };
    expect(beside(above, panel, room).top).toBe(12);
  });
});
