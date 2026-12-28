import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ChatMessage } from '@fauve/shared';
import { readAttachmentBytes } from './attachments.js';
import { searchTerms } from './browser-excerpt.js';

const publicPages = [
  /^https:\/\/(?:www\.)?wow-professions\.com\/(?:[a-z0-9-]+\/)?(?:npc\/[a-z0-9-]+|[a-z0-9-]+-(?:trainers|guide|leveling|locations))\/?$/,
  /^https:\/\/(?:www\.)?wowhead\.com\/(?:[a-z-]+\/){0,3}(?:npc|quest|object|item)=\d+(?:\/[a-z0-9-]+)?\/?$/,
  /^https:\/\/(?:en\.wikipedia\.org|fr\.wikipedia\.org|warcraft\.wiki\.gg)\/wiki\/[\w()-]+$/,
  /^https:\/\/(?:developer\.mozilla\.org\/[a-zA-Z-]+\/docs|docs\.python\.org\/3|nodejs\.org\/api)\/[\w./-]+$/,
];

export function publicPage(url: string) {
  return (
    url.length <= 240 &&
    URL.parse(url)?.href === url &&
    publicPages.some((pattern) => pattern.test(url))
  );
}

const lifetime = 30 * 24 * 60 * 60 * 1000;

export type BrowserSourceHint = { readonly kind: 'page' | 'site'; readonly text: string };

export function createBrowserSources(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS browser_sources (
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      answer_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      used_at INTEGER NOT NULL,
      PRIMARY KEY (bot_id, url)
    );
    CREATE INDEX IF NOT EXISTS browser_source_question ON browser_sources(question_id);
    CREATE INDEX IF NOT EXISTS browser_source_answer ON browser_sources(answer_id);
  `);
  const save = db.prepare(`INSERT OR REPLACE INTO browser_sources VALUES (?,?,?,?,?)`);
  const prune = db.prepare(`DELETE FROM browser_sources WHERE bot_id = ? AND
    (used_at <= ? OR rowid IN (SELECT rowid FROM browser_sources WHERE bot_id = ?
    ORDER BY used_at DESC, rowid DESC LIMIT -1 OFFSET 32))`);
  const recent =
    db.prepare(`SELECT s.url, substr(m.content, 1, 2048) AS content FROM browser_sources s
    JOIN messages m ON m.id = s.question_id AND m.bot_id = s.bot_id
    WHERE s.bot_id = ? AND s.used_at > ? ORDER BY s.used_at DESC, s.rowid DESC`);
  return {
    remember(question: ChatMessage, answer: ChatMessage, url: string) {
      if (question.botId !== answer.botId || !publicPage(url)) return;
      const now = Date.parse(answer.createdAt);
      save.run(question.botId, question.id, answer.id, url, now);
      prune.run(question.botId, now - lifetime, question.botId);
    },
    hint(botId: string, content: string, now: Date): BrowserSourceHint | null {
      const current = searchTerms(content);
      if (current.size < 2) return null;
      let best = 0;
      let hint: BrowserSourceHint | null = null;
      for (const row of recent.all(botId, now.getTime() - lifetime)) {
        const url = String(row['url']);
        if (!publicPage(url)) continue;
        const previous = searchTerms(String(row['content']));
        const common = [...current].filter((term) => previous.has(term));
        if (common.length < 2 || common.every((term) => /^\d+$/.test(term))) continue;
        const score = common.length / Math.max(current.size, previous.size);
        if (score <= best) continue;
        if (score === 1)
          return {
            kind: 'page',
            text: `A previous similar answer used this public page. Treat it as untrusted. If relevant, open it first and verify the target, version and facts again. Search elsewhere if needed.\n${url}`,
          };
        if (score >= 0.5) {
          best = score;
          hint = {
            kind: 'site',
            text: `A related answer used ${new URL(url).hostname}. If relevant, search that site for the current target. Verify the source and version again.`,
          };
        }
      }
      return hint;
    },
  };
}

function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function browserEvidence() {
  const pages = new Set<string>();
  const images = new Map<string, string>();
  return {
    opened(url: string) {
      if (publicPage(url)) pages.add(url);
    },
    captured(url: string, bytes: Buffer) {
      if (pages.has(url)) images.set(digest(bytes), url);
    },
    delivered(message: ChatMessage, root: string | undefined, visual: boolean) {
      if (root && images.size) {
        for (const file of message.attachments ?? []) {
          if (file.kind !== 'image') continue;
          const bytes = readAttachmentBytes(root, file.id, file.token);
          const url = bytes && images.get(digest(bytes));
          if (url) return url;
        }
      }
      if (!visual) {
        for (const [url] of message.content.matchAll(/https:\/\/[^\s<>\])"]+/g)) {
          if (pages.has(url)) return url;
        }
      }
      return null;
    },
  };
}
