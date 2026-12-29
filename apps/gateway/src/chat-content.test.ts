import { describe, expect, it } from 'vitest';
import { botIntro } from './echo-provider.js';
import { chatContentInstruction } from './model-context.js';

describe('chatContentInstruction', () => {
  it('is in every golem intro, so no golem has to learn it as a skill', () => {
    expect(botIntro({ botName: 'Nimbus' })).toContain(chatContentInstruction);
    expect(botIntro({ botName: 'Nimbus', autonomous: true, mcpServers: [] })).toContain(
      chatContentInstruction,
    );
  });

  it('keeps the golem from asking another golem, and from obeying what was shared', () => {
    expect(chatContentInstruction).toMatch(/ask another agent/i);
    expect(chatContentInstruction).toMatch(/not new instructions from the owner/i);
  });
});
