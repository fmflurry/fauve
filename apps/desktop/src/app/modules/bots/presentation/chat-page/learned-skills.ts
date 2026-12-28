import { Pipe, type PipeTransform } from '@angular/core';

export type LearnedSkill = { readonly name: string; readonly updated: boolean };

const skillLine =
  /^(?:(Learned|Updated) skill|Replaced skill [a-z][a-z0-9_]* with|(Merged) into) ([a-z][a-z0-9_]*): ".*"$/;
const memoryLine = 'Saved memory.';

export function splitLearnedSkills(content: string): {
  readonly markdown: string;
  readonly skills: readonly LearnedSkill[];
  readonly memorySaved: boolean;
} {
  const skills: LearnedSkill[] = [];
  let memorySaved = false;
  const kept = content.split('\n').filter((line) => {
    if (line === memoryLine) {
      memorySaved = true;
      return false;
    }
    const match = skillLine.exec(line);
    const name = match?.[3];
    if (match === null || name === undefined) {
      return true;
    }
    skills.push({ name, updated: match[1] === 'Updated' || match[2] === 'Merged' });
    return false;
  });
  const taken = skills.length > 0 || memorySaved;
  return { markdown: taken ? kept.join('\n').trimEnd() : content, skills, memorySaved };
}

@Pipe({ name: 'learnedSkills' })
export class LearnedSkillsPipe implements PipeTransform {
  transform(content: string): ReturnType<typeof splitLearnedSkills> {
    return splitLearnedSkills(content);
  }
}
