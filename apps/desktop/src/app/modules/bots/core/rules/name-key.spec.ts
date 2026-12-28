import { nameKey } from '@/modules/bots/core/rules/name-key';

describe('nameKey', () => {
  it('reads a name in any case and spacing as the same golem', () => {
    expect(nameKey('  Docteur \n Golem ')).toBe(nameKey('docteur golem'));
    expect(nameKey('Docteur Golem')).not.toBe(nameKey('Docteur Golems'));
  });
});
