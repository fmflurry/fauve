import { friendlySkillName } from './skill-name';

describe('friendlySkillName', () => {
  it('shows the bundled Medic skill by its current name', () => {
    expect(friendlySkillName('doctor_golem')).toBe('Medic');
  });

  it('hides the bot prefix of a learned skill', () => {
    expect(friendlySkillName('fauve_dev__repondre_vite', true)).toBe('Repondre vite');
    expect(friendlySkillName('nimbus__no_emoji', true)).toBe('No emoji');
  });

  it('humanizes an owner skill name', () => {
    expect(friendlySkillName('greet')).toBe('Greet');
    expect(friendlySkillName('no_emoji')).toBe('No emoji');
  });

  it('keeps a prefixed owner skill intact', () => {
    expect(friendlySkillName('api__spec')).toBe('Api spec');
  });
});
