import {
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import path from 'node:path';

export type AgentRootMove = {
  readonly from: string;
  readonly to: string;
  readonly claudeProjects: string;
  readonly log: (line: string) => void;
};

export type AgentRootMoveResult = {
  readonly moved: readonly string[];
  readonly transcripts: readonly string[];
  readonly left: readonly string[];
  readonly linked: boolean;
};

const nothing: AgentRootMoveResult = { moved: [], transcripts: [], left: [], linked: false };

export function claudeProjectFolder(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

export function migrateAgentRoot(move: AgentRootMove): AgentRootMoveResult {
  const from = path.resolve(move.from);
  const to = path.resolve(move.to);
  if (from === to) {
    return nothing;
  }
  const stat = lstatSync(from, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isDirectory()) {
    return nothing;
  }
  if (!existsSync(to)) {
    move.log(`agent root: ${to} is missing, ${from} is left in place`);
    return nothing;
  }
  const realTo = realpathSync(to);
  const moved: string[] = [];
  const transcripts: string[] = [];
  const left: string[] = [];
  for (const name of readdirSync(from).sort()) {
    const source = path.join(from, name);
    const target = path.join(to, name);
    if (existsSync(target)) {
      left.push(name);
      continue;
    }
    try {
      moveEntry(source, target);
      moved.push(name);
    } catch (error) {
      move.log(`agent root: could not move ${name}: ${(error as Error).message}`);
      left.push(name);
      continue;
    }
    if (name.startsWith('_') || !lstatSync(target).isDirectory()) {
      continue;
    }
    const oldCwds = new Set([source, realOrSelf(path.dirname(source), name)]);
    const newCwd = path.join(realTo, name);
    for (const oldCwd of oldCwds) {
      if (moveTranscripts(move, oldCwd, newCwd)) {
        transcripts.push(name);
        break;
      }
    }
  }
  let linked = false;
  if (left.length === 0 && readdirSync(from).length === 0) {
    try {
      rmdirSync(from);
      symlinkSync(realTo, from, 'dir');
      linked = true;
    } catch (error) {
      move.log(`agent root: could not link ${from}: ${(error as Error).message}`);
    }
  }
  if (moved.length > 0 || left.length > 0) {
    move.log(
      `agent root: moved ${moved.length} folder(s) from ${from} to ${realTo}, ${transcripts.length} with Claude Code sessions` +
        (left.length > 0 ? `; left in place (already at the new root): ${left.join(', ')}` : ''),
    );
  }
  return { moved, transcripts, left, linked };
}

function realOrSelf(parent: string, name: string): string {
  try {
    return path.join(realpathSync(parent), name);
  } catch {
    return path.join(parent, name);
  }
}

function moveEntry(source: string, target: string): void {
  try {
    renameSync(source, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') {
      throw error;
    }
    cpSync(source, target, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    rmSync(source, { recursive: true, force: true });
  }
}

function moveTranscripts(move: AgentRootMove, oldCwd: string, newCwd: string): boolean {
  const source = path.join(move.claudeProjects, claudeProjectFolder(oldCwd));
  const target = path.join(move.claudeProjects, claudeProjectFolder(newCwd));
  if (source === target || !lstatSync(source, { throwIfNoEntry: false })?.isDirectory()) {
    return false;
  }
  try {
    if (!existsSync(target)) {
      moveEntry(source, target);
      return true;
    }
    for (const name of readdirSync(source)) {
      if (!existsSync(path.join(target, name))) {
        moveEntry(path.join(source, name), path.join(target, name));
      }
    }
    return true;
  } catch (error) {
    move.log(`agent root: could not move the sessions of ${oldCwd}: ${(error as Error).message}`);
    return false;
  }
}
