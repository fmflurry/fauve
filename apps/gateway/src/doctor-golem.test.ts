import { doctorGolemId, golemTemplates } from '@fauve/shared';
import { expect, it } from 'vitest';
import { seedTeam, templateSkill } from './doctor-golem.js';
import { openBotStore } from './store.js';

it('seeds the two base golems with approvals only on an empty installation', () => {
  const store = openBotStore(':memory:');
  seedTeam(store, () => new Date());
  expect(store.listBots().map((bot) => bot.name)).toEqual(['Chef des Golems', 'Medic']);
  expect(store.listBots()[0]?.orchestration).toBe(true);
  expect(store.readSettings().autonomous).toBe(false);
  store.writeSettings({ autonomous: true });
  seedTeam(store, () => new Date());
  expect(store.listBots()).toHaveLength(2);
  expect(store.readSettings().autonomous).toBe(true);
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
  for (const name of ['original', 'custom']) {
    store.createBotWithSkill(
      { id: crypto.randomUUID(), name, createdAt, templateId: 'coder' },
      { name, body: name === 'original' ? legacy : legacy + ' Keep this.' },
    );
  }
  seedTeam(store, clock);
  expect(store.getBot(doctorGolemId)?.name).toBe('Medic');
  expect(store.listSkills().find((s) => s.name === 'original')?.body).toBe(templateSkill(coder));
  expect(store.listSkills().find((s) => s.name === 'custom')?.body).toBe(legacy + ' Keep this.');
  store.close();
});
