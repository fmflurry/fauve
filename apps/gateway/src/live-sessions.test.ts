import { describe, expect, it } from 'vitest';
import { LiveSessions } from './live-sessions.js';

describe('live agent sessions', () => {
  it('holds a session until every holder releases it', () => {
    const live = new LiveSessions();
    const one = live.hold('ses_a');
    const two = live.hold('ses_a');

    expect(live.has('ses_a')).toBe(true);
    one();
    expect(live.has('ses_a')).toBe(true);
    two();
    expect(live.has('ses_a')).toBe(false);
    expect(live.size).toBe(0);
  });

  it('ignores a release done twice, and never lets a release drop another session', () => {
    const live = new LiveSessions();
    const release = live.hold('ses_a');
    live.hold('ses_b');
    release();
    release();
    expect(live.has('ses_a')).toBe(false);
    expect(live.has('ses_b')).toBe(true);
    expect(live.size).toBe(1);
  });
});
