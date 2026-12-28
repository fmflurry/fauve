import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import {
  voxtralSecondsPerCent,
  liveSettingsSchema,
  voxtralModelsSchema,
  type SttProvider,
  type SttUpdate,
  type SttView,
} from '@fauve/shared';

// Keep a DB export separate from the gateway's decryption key. Never grant the
// Studio credential to a golem, or include it in general server settings.
function credential(file: string) {
  function key(create: boolean) {
    if (create) {
      try {
        writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    return readFileSync(file);
  }
  return {
    seal(value: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key(true), iv);
      return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    },
    open(value: Uint8Array) {
      const decipher = createDecipheriv('aes-256-gcm', key(false), value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(-16));
      return Buffer.concat([decipher.update(value.subarray(12, -16)), decipher.final()]).toString(
        'utf8',
      );
    },
  };
}

export function createSttStore(db: DatabaseSync, dbPath: string) {
  const keys = credential(dbPath + '.stt-key');
  db.exec(`
 CREATE TABLE IF NOT EXISTS stt_config (
 id INTEGER PRIMARY KEY CHECK(id=1), provider TEXT NOT NULL, cents INTEGER NOT NULL,
 vocabulary TEXT NOT NULL, credential BLOB
 );
 INSERT OR IGNORE INTO stt_config(id,provider,cents,vocabulary,credential) VALUES(1,'parakeet',500,'[]',NULL);
 CREATE TABLE IF NOT EXISTS live_voice_usage(month TEXT PRIMARY KEY, cents INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS stt_usage(month TEXT PRIMARY KEY,seconds INTEGER NOT NULL);
 `);
  const columns = db.prepare('PRAGMA table_info(stt_config)').all();
  if (!columns.some((row) => row.name === 'live'))
    db.exec('ALTER TABLE stt_config ADD COLUMN live TEXT');
  if (!columns.some((row) => row.name === 'models'))
    db.exec('ALTER TABLE stt_config ADD COLUMN models TEXT');
  const read = db.prepare(
    'SELECT provider,cents,vocabulary,live,models,COALESCE((SELECT cents FROM live_voice_usage WHERE month=?),0) AS live_used,credential IS NOT NULL AS configured,COALESCE((SELECT seconds FROM stt_usage WHERE month=?),0) AS used FROM stt_config WHERE id=1',
  );
  function view(month: string): SttView {
    const row = read.get(month, month)!;
    return {
      provider: row.provider as SttProvider,
      limitCents: Number(row.cents),
      vocabulary: JSON.parse(String(row.vocabulary)) as string[],
      ...(row.models ? { models: voxtralModelsSchema.parse(JSON.parse(String(row.models))) } : {}),
      keySet: row.configured === 1,
      month,
      ...(row.live ? { live: liveSettingsSchema.parse(JSON.parse(String(row.live))) } : {}),
      liveUsedCents: Number(row.live_used),
      usedSeconds: Number(row.used),
    };
  }
  // A single conditional write covers the first request of the month and all
  // competing devices. A lost response can still have cost money.
  const reserve = db.prepare(`INSERT INTO stt_usage(month,seconds)
 SELECT ?,? FROM stt_config WHERE provider='voxtral' AND credential IS NOT NULL AND ?<=cents*?
 ON CONFLICT(month) DO UPDATE SET seconds=seconds+excluded.seconds
 WHERE seconds+excluded.seconds <= (SELECT cents*? FROM stt_config)`);
  return {
    view,
    reserveLive(month: string, cents: number) {
      return (
        db
          .prepare(
            `INSERT INTO live_voice_usage(month,cents)
        SELECT ?,? FROM stt_config WHERE provider='voxtral' AND credential IS NOT NULL AND ?<=json_extract(live,'$.limitCents')
        ON CONFLICT(month) DO UPDATE SET cents=cents+excluded.cents
        WHERE cents+excluded.cents <= (SELECT json_extract(live,'$.limitCents') FROM stt_config)`,
          )
          .run(month, cents, cents).changes === 1
      );
    },
    save(update: SttUpdate, month: string) {
      const { provider, limitCents, vocabulary, apiKey } = update;
      const changed = db
        .prepare(
          `UPDATE stt_config SET provider=?, cents=?, vocabulary=?, live=?, models=COALESCE(?,models),
 credential=CASE WHEN ? THEN ? ELSE credential END
 WHERE id=1 AND (?!='voxtral' OR ? OR (? AND credential IS NOT NULL))`,
        )
        .run(
          provider,
          limitCents,
          JSON.stringify(vocabulary),
          provider === 'voxtral' && update.live ? JSON.stringify(update.live) : null,
          update.models ? JSON.stringify(update.models) : null,
          Number(apiKey !== undefined),
          apiKey ? keys.seal(apiKey) : null,
          provider,
          Number(Boolean(apiKey)),
          Number(apiKey === undefined),
        );
      return changed.changes ? view(month) : null;
    },
    token() {
      const encrypted = db
        .prepare('SELECT credential FROM stt_config WHERE id=1')
        .get()?.credential;
      return encrypted instanceof Uint8Array ? keys.open(encrypted) : null;
    },
    reserve(month: string, seconds: number) {
      return (
        reserve.run(month, seconds, seconds, voxtralSecondsPerCent, voxtralSecondsPerCent)
          .changes === 1
      );
    },
  };
}
export type SttStore = ReturnType<typeof createSttStore>;
