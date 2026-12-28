import { createHash } from 'node:crypto';
import type { SkillRow } from './store.js';
import { skillNamePattern } from '@fauve/shared';

export function canDeferSkill(skill: SkillRow): boolean {
  return (
    !skill.global && !skill.learned && skill.body.length > 300 && skillNamePattern.test(skill.name)
  );
}

export function previewSkill(skill: SkillRow): string {
  const preview = skill.body.replace(/\s+/g, ' ').slice(0, 100);
  return `On demand: call read_skill on fauve-ui before using ${skill.name} (${sectionHash(skill.body)}). Preview: ${JSON.stringify(preview)}`;
}

export type ContextSection = {
  readonly key: string;
  readonly text: string;
};

export type ContextHashes = Readonly<Record<string, string>>;

function sectionHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function contextHash(section: ContextSection): string {
  const text =
    section.key === 'session'
      ? section.text.replace(
          /^<<(sessions?)-([a-f0-9]{24})>>\n([\s\S]*?)\n<<\/\1-\2>>$/gm,
          '<<$1>>\n$3\n<</$1>>',
        )
      : section.text;
  return sectionHash(text);
}

export function contextHashes(sections: readonly ContextSection[]): Record<string, string> {
  return Object.fromEntries(sections.map((section) => [section.key, contextHash(section)]));
}

export function changedContext(
  sections: readonly ContextSection[],
  stored: ContextHashes | null | undefined,
): string {
  if (stored === null || stored === undefined) {
    return sections.map((section) => section.text).join('\n\n');
  }
  const now = new Set(sections.map((section) => section.key));
  const changed = sections
    .filter((section) => stored[section.key] !== contextHash(section))
    .map((section) => section.text);
  const gone = Object.keys(stored)
    .filter((key) => !now.has(key))
    .map((key) => `${goneLabel(key)} given earlier in this session no longer applies.`);
  if (changed.length === 0 && gone.length === 0) {
    return '';
  }
  return [
    'Changed since your last turn (each part replaces the one you were given before):',
    ...changed,
    ...gone,
  ].join('\n\n');
}

function goneLabel(key: string): string {
  const skill = /^skill:(.+)$/.exec(key);
  if (skill !== null) {
    return `The skill ${skill[1]}`;
  }
  return `The ${sectionLabels[key] ?? key.replace(/-/g, ' ')}`;
}

const sectionLabels: Readonly<Record<string, string>> = {
  'shared-memory': 'Shared memory',
  memory: 'Memory',
  golems: 'list of existing agents',
  companion: 'instruction about the companion agent',
  'golems-instruction': 'instruction about other agents',
  health: 'Agent health',
  'health-instruction': 'healer instruction',
  mention: 'instruction about tagging agents',
  cards: 'FauveBoard instruction',
  schedule: 'scheduling instruction',
  notify: 'notification instruction',
  attach: 'instruction about attaching files',
  session: 'work session note',
};

export function parseContextHashes(raw: string | null | undefined): ContextHashes | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return null;
    }
    const entries = Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    );
    return Object.fromEntries(entries);
  } catch {
    return null;
  }
}
