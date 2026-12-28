import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { claudeProjectFolder, migrateAgentRoot } from './agent-root-migration.js';

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'fauve-root-move-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function layout(name: string) {
  const base = path.join(scratch, name);
  const home = path.join(base, 'home');
  const from = path.join(home, '.fauve', 'acp');
  const to = path.join(base, 'outside', 'acp');
  const projects = path.join(home, '.claude', 'projects');
  mkdirSync(from, { recursive: true });
  mkdirSync(to, { recursive: true });
  mkdirSync(projects, { recursive: true });
  return { from, to, projects };
}

describe('migrateAgentRoot', () => {
  it('names a transcripts folder the way Claude Code does', () => {
    expect(claudeProjectFolder('/Users/sample/.fauve/acp/bot-1')).toBe(
      '-Users-sample--fauve-acp-bot-1',
    );
  });

  it("moves each golem's folder and its Claude Code sessions, then links the old root", () => {
    const { from, to, projects } = layout('full');
    const bot = 'd0c70601-6013-4b07-8000-000000000001';
    mkdirSync(path.join(from, bot, 'notes'), { recursive: true });
    writeFileSync(path.join(from, bot, 'notes', 'plan.md'), 'keep me');
    mkdirSync(path.join(from, '_models'));
    const oldSessions = path.join(projects, claudeProjectFolder(path.join(from, bot)));
    mkdirSync(oldSessions);
    writeFileSync(path.join(oldSessions, 'session-1.jsonl'), '{"type":"user"}\n');
    const lines: string[] = [];

    const result = migrateAgentRoot({
      from,
      to,
      claudeProjects: projects,
      log: (l) => lines.push(l),
    });

    expect(result.moved).toEqual(['_models', bot]);
    expect(result.transcripts).toEqual([bot]);
    expect(readFileSync(path.join(to, bot, 'notes', 'plan.md'), 'utf8')).toBe('keep me');
    const newSessions = path.join(projects, claudeProjectFolder(path.join(to, bot)));
    expect(readFileSync(path.join(newSessions, 'session-1.jsonl'), 'utf8')).toContain('user');
    expect(existsSync(oldSessions)).toBe(false);
    expect(lstatSync(from).isSymbolicLink()).toBe(true);
    expect(readlinkSync(from)).toBe(to);
    expect(readFileSync(path.join(from, bot, 'notes', 'plan.md'), 'utf8')).toBe('keep me');
    expect(lines.join('\n')).toMatch(/moved 2 folder\(s\)/);

    expect(migrateAgentRoot({ from, to, claudeProjects: projects, log: () => {} })).toEqual({
      moved: [],
      transcripts: [],
      left: [],
      linked: false,
    });
  });

  it('never overwrites a folder already at the new root, and keeps the old root then', () => {
    const { from, to, projects } = layout('clash');
    mkdirSync(path.join(from, 'bot-a'));
    writeFileSync(path.join(from, 'bot-a', 'old.txt'), 'old');
    mkdirSync(path.join(to, 'bot-a'));
    writeFileSync(path.join(to, 'bot-a', 'new.txt'), 'new');
    mkdirSync(path.join(from, 'bot-b'));

    const result = migrateAgentRoot({ from, to, claudeProjects: projects, log: () => {} });

    expect(result.moved).toEqual(['bot-b']);
    expect(result.left).toEqual(['bot-a']);
    expect(result.linked).toBe(false);
    expect(readFileSync(path.join(from, 'bot-a', 'old.txt'), 'utf8')).toBe('old');
    expect(existsSync(path.join(to, 'bot-a', 'old.txt'))).toBe(false);
    expect(lstatSync(from).isDirectory()).toBe(true);
  });

  it('merges sessions into a transcripts folder that already exists, keeping its files', () => {
    const { from, to, projects } = layout('merge');
    mkdirSync(path.join(from, 'bot-c'));
    const oldSessions = path.join(projects, claudeProjectFolder(path.join(from, 'bot-c')));
    const newSessions = path.join(projects, claudeProjectFolder(path.join(to, 'bot-c')));
    mkdirSync(oldSessions);
    mkdirSync(newSessions);
    writeFileSync(path.join(oldSessions, 'a.jsonl'), 'old a');
    writeFileSync(path.join(oldSessions, 'b.jsonl'), 'old b');
    writeFileSync(path.join(newSessions, 'b.jsonl'), 'new b');

    migrateAgentRoot({ from, to, claudeProjects: projects, log: () => {} });

    expect(readFileSync(path.join(newSessions, 'a.jsonl'), 'utf8')).toBe('old a');
    expect(readFileSync(path.join(newSessions, 'b.jsonl'), 'utf8')).toBe('new b');
  });

  it('does nothing when there is no old root, or it is the new root', () => {
    const { to, projects } = layout('none');
    const missing = path.join(scratch, 'none', 'nowhere');
    expect(
      migrateAgentRoot({ from: missing, to, claudeProjects: projects, log: () => {} }).moved,
    ).toEqual([]);
    expect(
      migrateAgentRoot({ from: to, to, claudeProjects: projects, log: () => {} }).moved,
    ).toEqual([]);
  });
});
