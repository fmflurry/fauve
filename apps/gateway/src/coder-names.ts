import { z } from 'zod';

export const namesFile = '.fauve-branches.json';
export const namesHelp = `Fix ${namesFile} at the root of the project and commit it. Expected: {"branch": "<type>/[<id>-]<slug>", "defaultType": "feat"}. The name needs one <slug>, an <id> only goes between brackets, and other characters are letters, digits, "-", "_" and "/". No part can be a reserved name such as "con" or "head", and the name cannot start with "origin/", "refs/", "heads/", "tags/" or "remotes/".`;

const types = [
  'build',
  'chore',
  'ci',
  'docs',
  'feat',
  'fix',
  'perf',
  'refactor',
  'revert',
  'style',
  'test',
];
// Every name that passes is a valid Git ref, never an option, and has no dot to climb with.
const branchName = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*$/i;
export const validBranch = (branch: string) => branchName.test(branch);
export const folderOf = (branch: string) => branch.replaceAll('/', '-');

// Windows device names, HEAD on a disk that ignores case, and the names cards get without a file.
const reserved = /^(?:con|prn|aux|nul|com\d|lpt\d|head|fauve-(?:card-)?[a-f0-9]{24})$/i;
// Git would read such a branch before the ref it looks like: origin/main, heads/main.
const refPrefix = /^(?:refs|heads|tags|remotes|origin)\//i;
const usable = (branch: string) =>
  !refPrefix.test(branch) &&
  ![folderOf(branch), ...branch.split('/')].some((part) => reserved.test(part));

const convention = z
  .strictObject({
    branch: z.string().max(60),
    defaultType: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,15}$/)
      .default('feat'),
  })
  .refine((value) =>
    [undefined, '1'].every((id) => {
      const name = render(value.branch, value.defaultType, id, 'a');
      return (
        validBranch(name) &&
        usable(name) &&
        name !== render(value.branch, value.defaultType, id, 'b')
      );
    }),
  );
export type NameConvention = z.infer<typeof convention>;

export function parseConvention(text: string): NameConvention | null {
  try {
    // Notepad and Windows PowerShell can save a byte order mark.
    return convention.parse(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch {
    return null;
  }
}

// A placeholder left over, such as a second <slug> or an <id> outside brackets, fails validBranch.
function render(pattern: string, type: string, id: string | undefined, slug: string) {
  return pattern
    .replace(/\[([^\][]*<id>[^\][]*)\]/, id ? '$1' : '')
    .replace('<id>', id ?? '<id>')
    .replace('<type>', type)
    .replace('<slug>', slug);
}

const letters: Record<string, string> = { œ: 'oe', æ: 'ae', ß: 'ss', ø: 'o', ł: 'l' };
function slugOf(text: string) {
  const slug = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[œæßøł]/g, (letter) => letters[letter]!)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return /^.{1,40}(?=-|$)/.exec(slug)?.[0] ?? slug.slice(0, 40);
}

/** The names a card can take, best first. The later ones carry its key, for a name already in use. */
export function branchChoices(
  { branch, defaultType }: NameConvention,
  card: { title: string; workItem?: string },
  key: string,
): string[] {
  const title = card.title.replace(/^\s*\/(?:code|ship)\s+(?:\[[^\]]*\]\s*)?/i, '').trim();
  const [, prefix = '', rest = ''] = /^([a-z0-9-]+)(?:\([^()]*\))?!?:(.*)$/is.exec(title) ?? [];
  const typed = [...types, defaultType].includes(prefix.toLowerCase());
  const type = typed ? prefix.toLowerCase() : defaultType;
  const slug = slugOf(typed ? rest : title) || 'card-' + key.slice(0, 8);
  return ['', '-' + key.slice(0, 6), '-' + key]
    .map((suffix) => render(branch, type, card.workItem, slug + suffix))
    .filter(usable);
}

/** Case is ignored because a branch is also a file, and macOS and Windows disks ignore it. */
export function freeBranch(
  choices: readonly string[],
  branches: readonly string[],
  busy: (branch: string) => boolean,
): string | undefined {
  const used = branches.map((branch) => branch.toLowerCase());
  return choices.find((choice) => {
    const name = choice.toLowerCase();
    return (
      !used.some(
        (other) =>
          folderOf(other) === folderOf(name) ||
          other.startsWith(name + '/') ||
          name.startsWith(other + '/'),
      ) && !busy(choice)
    );
  });
}
