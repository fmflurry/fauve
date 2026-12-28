import { describe, expect, it } from 'vitest';
import { statusInstruction } from './activity-status.js';
import { botIntro } from './echo-provider.js';
import { autonomousInstruction, manualInstruction } from './model-context.js';

const sayThenDo = /announce an action only when you start it in the same turn/i;
const actAutonomously = /autonomous mode is on/i;

describe('base behaviors', () => {
  it('tells every golem to announce an action only when it starts it in the same turn', () => {
    expect(statusInstruction).toMatch(sayThenDo);
    expect(botIntro({ botName: 'Nimbus' })).toMatch(sayThenDo);
    expect(botIntro({ botName: 'Nimbus', autonomous: true, mcpServers: [] })).toMatch(sayThenDo);
  });

  it('keeps autonomous work within scope and reports real blockers', () => {
    const on = botIntro({ botName: 'Nimbus', autonomous: true, mcpServers: [] });
    expect(on).toContain(autonomousInstruction);
    expect(autonomousInstruction).toMatch(actAutonomously);
    expect(autonomousInstruction).toMatch(/requested scope and current permissions/i);
    expect(autonomousInstruction).toMatch(/tmux session and hook prompts/i);
    expect(autonomousInstruction).toMatch(/owner.s decision.*wait/i);
    expect(autonomousInstruction).toMatch(/secret.*physical action/i);
    expect(autonomousInstruction).toMatch(/report only.*results confirm/i);
    expect(on).not.toMatch(/never mention (a card|an approval)|no approval to wait for/i);
  });

  it('leaves the per-action approval mode, the default, unchanged', () => {
    const off = botIntro({ botName: 'Nimbus' });
    expect(off).toContain(manualInstruction);
    expect(off).not.toMatch(actAutonomously);
    expect(manualInstruction).not.toMatch(/tmux|hook/i);
  });
});
