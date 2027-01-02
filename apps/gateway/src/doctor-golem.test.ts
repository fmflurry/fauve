import { chefGolemId, doctorGolemId, golemTemplates } from '@fauve/shared';
import { expect, it } from 'vitest';
import { seedTeam, templateSkill } from './doctor-golem.js';
import { openBotStore } from './store.js';

it('enables parallel sessions on first run and leaves autonomy to the gateway default', () => {
  const store = openBotStore(':memory:');
  seedTeam(store, () => new Date());
  expect(store.listBots().map((bot) => bot.name)).toEqual(['Chef', 'Medic']);
  expect(store.listBots()[0]?.orchestration).toBe(true);
  expect(store.readSettings().orchestration).toBe(true);
  expect(store.readSettings().autonomous).toBeUndefined();
  store.writeSettings({ autonomous: false, orchestration: false });
  seedTeam(store, () => new Date());
  expect(store.listBots()).toHaveLength(2);
  expect(store.readSettings()).toMatchObject({ autonomous: false, orchestration: false });
  store.close();
});

it('respects existing settings even when there are no agents yet', () => {
  const store = openBotStore(':memory:');
  store.writeSettings({ autonomous: true, orchestration: false });
  seedTeam(store, () => new Date());
  expect(store.readSettings()).toMatchObject({ autonomous: true, orchestration: false });
  store.close();
});

it('updates the bundled coordinator without taking a name or overwriting personal edits', () => {
  const store = openBotStore(':memory:');
  const clock = () => new Date();
  const createdAt = clock().toISOString();
  const other = crypto.randomUUID();
  store.createBotWithSkill(
    { id: chefGolemId, name: 'Chef des Golems', createdAt },
    { name: 'team_coordinator', body: 'Coordinate my team.' },
  );
  store.createBot({ id: other, name: 'chef', createdAt });
  seedTeam(store, clock);
  expect(store.getBot(chefGolemId)?.name).toBe('Chef des Golems');
  store.updateBot(other, { name: 'Scout' });
  seedTeam(store, clock);
  expect(store.getBot(chefGolemId)?.name).toBe('Chef');
  expect(store.listEnabledSkills(chefGolemId)[0]?.body).toBe('Coordinate my team.');
  store.updateBot(chefGolemId, { name: 'Captain' });
  seedTeam(store, clock);
  expect(store.getBot(chefGolemId)?.name).toBe('Captain');
  store.close();
});

it('migrates only the default Medic name and unchanged Coder guidance in place', () => {
  const store = openBotStore(':memory:');
  const clock = () => new Date();
  const createdAt = clock().toISOString();
  store.createBot({ id: doctorGolemId, name: 'Docteur Golem', createdAt });
  const coder = golemTemplates.find((t) => t.id === 'coder')!;
  const legacy = templateSkill({
    ...coder,
    avoid:
      'Only use start_code_session with Harness Manifesto. Never publish or deploy without approval.',
    requires: 'Connect an ACP agent and configure projects with Harness Manifesto on the gateway.',
  });
  const previous = templateSkill(coder).replace('an interactive shell', 'a shell');
  for (const [name, body] of [
    ['original', legacy],
    ['previous', previous],
    ['custom', legacy + ' Keep this.'],
  ] as const) {
    store.createBotWithSkill(
      { id: crypto.randomUUID(), name, createdAt, templateId: 'coder' },
      { name, body },
    );
  }
  seedTeam(store, clock);
  expect(store.getBot(doctorGolemId)?.name).toBe('Medic');
  expect(store.listSkills().find((s) => s.name === 'original')?.body).toBe(templateSkill(coder));
  expect(store.listSkills().find((s) => s.name === 'previous')?.body).toContain(
    'an interactive shell',
  );
  expect(store.listSkills().find((s) => s.name === 'custom')?.body).toBe(legacy + ' Keep this.');
  store.close();
});
