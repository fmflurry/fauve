import type { DatabaseSync } from 'node:sqlite';
import { companionPresetSchema, type CompanionPreset } from '@fauve/shared';

/** The owner's wardrobe stays on the gateway even when another golem takes the role. */
export function createCompanionPresets(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companion_presets (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL UNIQUE COLLATE NOCASE,
      profile TEXT NOT NULL
    )
  `);
  const list = db.prepare('SELECT id, label, profile FROM companion_presets ORDER BY rowid DESC');
  const insert = db.prepare(
    'INSERT INTO companion_presets (id, label, profile) VALUES (?, ?, ?) ON CONFLICT(label) DO NOTHING',
  );
  const remove = db.prepare('DELETE FROM companion_presets WHERE id = ?');
  return {
    list(): CompanionPreset[] {
      return list
        .all()
        .map(({ id, label, profile }) =>
          companionPresetSchema.parse({ ...JSON.parse(String(profile)), id, label }),
        );
    },
    add({ id, label, ...profile }: CompanionPreset): boolean {
      return insert.run(id, label, JSON.stringify(profile)).changes === 1;
    },
    remove(id: string): void {
      remove.run(id);
    },
  };
}
