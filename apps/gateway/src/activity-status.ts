import { printable } from './printable.js';

const marker = 'STATUS:';
const maxStatus = 80;
const maxHeld = 300;
const markerAt = /^\*{0,2}status:\*{0,2}/i;
const prefixLength = '**STATUS:'.length;

function startsMarker(head: string): boolean {
  const bare = head.replace(/^\*{1,2}/, '');
  return marker.startsWith(bare) || bare.startsWith(marker);
}

export const reasoningStatus = 'Working through it';

export const statusInstruction = `Before your first tool call and when the goal of the next step changes, send only one short line "${marker} <current action and subject>" in the owner's language (60 characters or fewer). For example, "${marker} Vérification de la fiche du PNJ". This is the live activity line. Never repeat it in prose or narrate individual calls. Announce an action only when you start it in the same turn. Before a step that can take a while, give its purpose on that line. The owner's next message reaches you only between two tool calls, so wait on external events in short checks of under a minute each.
Never open with an acknowledgment or an offer of help. When you have a web search tool, for a question about a fact on the web that you answer yourself, run one web search and answer from its results, not from memory. Say where it came from. Open a page only when the results do not answer the question or you need the original page for a visual. Reuse verified results and stop searching once you have what you need.
End every turn with a message in the owner's language containing the complete answer, any requested attachments and any remaining limitation. If you need clarification, ask the question and wait. If a tool is missing, explain what is missing briefly. Never end a turn on a tool call or with no words unless you were told to reply with exactly NO_REPLY.`;

export const looksLikeCode = /[{};]|=>|\bawait\b/;

const technical =
  /[`{}<>;|$\\=]|&&|=>|\bawait\b|https?:|__|(?:^|[\s("'])(?:~|\.{1,2})?\/\S|\S\/\S|\b[\w-]+\.(?:[cm]?[jt]sx?|json|md|py|sh|css|s?html?|ya?ml|toml|rs|go|sql|txt|lock|env|log|csv|swift|rb|java|kt|plist|sqlite)\b/i;

export function looksTechnical(text: string): boolean {
  return technical.test(text);
}

export function progressStatus(text: string): string | null {
  const plain = text.replace(/\*\*/g, '').replace(/\s*\(`[^`\n]+`\)/g, '');
  if (/^\s*>/m.test(plain)) return null;
  const first = plain.split(/(?:\r?\n|(?<=[.!?])\s+|;)/, 1)[0] ?? '';
  return looksTechnical(first) ? null : cleanStatus(first);
}

export function describedStatus(rawInput: unknown): string | null {
  const input = record(rawInput);
  if (input === null) {
    return null;
  }
  const description = input['description'];
  if (
    commandOf(input['command']) === null ||
    typeof description !== 'string' ||
    looksLikeCode.test(description) ||
    looksTechnical(description)
  ) {
    return null;
  }
  return cleanStatus(description);
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function cleanStatus(text: string): string | null {
  const line = printable(text).replace(/\s+/g, ' ').trim();
  return line.length > 0 ? cutAtWord(line, maxStatus) : null;
}

function cutAtWord(line: string, max: number): string {
  const chars = [...line];
  if (chars.length <= max) {
    return line;
  }
  const head = chars.slice(0, max - 1).join('');
  const space = chars[max - 1] === ' ' ? head.length : head.lastIndexOf(' ');
  const cut = space > head.length / 2 ? head.slice(0, space) : head;
  return `${cut.replace(/[\s,.;:–—-]+$/, '')}…`;
}

const toolPhrases: ReadonlyMap<string, string> = new Map(
  Object.entries({
    webfetch: 'Browsing the internet',
    fetch: 'Browsing the internet',
    websearch: 'Searching the web',
    codesearch: 'Searching the web',
    shell: 'Running a command',
    bash: 'Running a command',
    terminal: 'Running a command',
    execute: 'Running tools',
    read: 'Reading a file',
    write: 'Writing a file',
    edit: 'Editing a file',
    multiedit: 'Editing a file',
    patch: 'Editing a file',
    applypatch: 'Editing a file',
    grep: 'Searching files',
    glob: 'Searching files',
    list: 'Looking through files',
    ls: 'Looking through files',
    todowrite: 'Planning the steps',
    todoread: 'Planning the steps',
    task: 'Handing off a task',
    subagent: 'Handing off a task',
    skill: 'Loading a skill',
    question: 'Preparing a question',
    askbot: 'Talking with another agent',
    think: reasoningStatus,
  }),
);

const kindPhrases: ReadonlyMap<string, string> = new Map(
  Object.entries({
    read: 'Reading a file',
    edit: 'Editing a file',
    delete: 'Deleting a file',
    move: 'Moving a file',
    search: 'Searching files',
    execute: 'Running a command',
    think: reasoningStatus,
    fetch: 'Browsing the internet',
    switch_mode: 'Switching mode',
  }),
);

export const workingStatus = 'Working on it';

const bareToolName = /^[A-Za-z][A-Za-z0-9_-]*$/;
const mcpToolName = /^mcp__[A-Za-z0-9_-]+?__([A-Za-z][A-Za-z0-9_-]*)$/;
const browserTool = /^(?:fauve-)?(?:browser|playwright|puppeteer|chrome)[_-]/i;
const commandTitle = /^(?:(?:ba|z)?sh|shell|terminal|run|execute|command|exec)\s*[:>]\s*(.+)$/i;

function commandOf(value: unknown): string | null {
  if (typeof value === 'string') {
    return value.trim().length > 0 ? value : null;
  }
  if (Array.isArray(value) && value.every((part) => typeof part === 'string')) {
    const argv = value as string[];
    const shell = /^(?:\/\S*\/)?(?:ba|z)?sh$/.test(argv[0] ?? '') && /^-\w*c$/.test(argv[1] ?? '');
    const line = (shell ? argv.slice(2) : argv).join(' ').trim();
    return line.length > 0 ? line : null;
  }
  return null;
}

function titleCommand(title: string, kind: unknown): string | null {
  const line = printable(title).trim();
  const named = commandTitle.exec(line)?.[1] ?? /^\$\s+(.+)$/.exec(line)?.[1];
  if (named !== undefined) {
    return named;
  }
  const quoted = /^`([^`]+)`$/.exec(line)?.[1];
  if (quoted !== undefined) {
    return quoted;
  }
  return kind === 'execute' && looksTechnical(line) ? line : null;
}

const readPrograms = new Set(
  'cat head tail less more ls tree wc stat file pwd du df sed awk jq bat nl od xxd sort uniq cut diff cmp realpath readlink basename dirname which type'.split(
    ' ',
  ),
);
const searchPrograms = new Set('grep egrep rg ag ack find fd locate'.split(' '));
const ignoredPrograms = new Set(
  'cd pushd popd export set true echo printf sleep source .'.split(' '),
);
const gitReads = new Set(
  'status log diff show blame branch rev-parse ls-files describe'.split(' '),
);
const packagePrograms =
  /^(?:npm|pnpm|yarn|bun|npx|pip3?|uv|brew|cargo|apt(?:-get)?|gem|go|poetry)$/;

export function commandStatus(command: string): string {
  const found = new Set<string>();
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const words = segment
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 0);
    while (words.length > 0 && (/^\w+=/.test(words[0] ?? '') || words[0] === 'sudo')) {
      words.shift();
    }
    const program = (words[0] ?? '').split('/').pop() ?? '';
    const rest = words.slice(1).join(' ');
    if (program.length === 0 || ignoredPrograms.has(program)) {
      continue;
    }
    if (/\b(?:test|tests|vitest|jest|pytest|mocha)\b/.test(`${program} ${rest}`)) {
      found.add('Running the tests');
    } else if (/\b(?:build|tsc|make|xcodebuild)\b/.test(`${program} ${rest}`)) {
      found.add('Building the project');
    } else if (packagePrograms.test(program) && /\b(?:install|add|i|update|upgrade)\b/.test(rest)) {
      found.add('Installing dependencies');
    } else if (/\b(?:lint|eslint|prettier|format|typecheck)\b/.test(`${program} ${rest}`)) {
      found.add('Checking the code');
    } else if (program === 'curl' || program === 'wget' || program === 'http') {
      found.add('Browsing the internet');
    } else if (program === 'git') {
      found.add(
        gitReads.has(words[1] ?? '')
          ? 'Checking the project history'
          : 'Updating the project history',
      );
    } else if (program === 'rm' || program === 'rmdir' || program === 'trash') {
      found.add('Deleting files');
    } else if (['mkdir', 'touch', 'cp', 'mv', 'ln', 'chmod'].includes(program)) {
      found.add('Organizing files');
    } else if (searchPrograms.has(program)) {
      found.add('Searching files');
    } else if (readPrograms.has(program)) {
      found.add('Reading files');
    } else if (/^(?:node|python3?|deno|bun|ruby|osascript|tsx)$/.test(program)) {
      found.add('Running a script');
    } else {
      found.add('Running a command');
    }
  }
  const order = [
    'Running the tests',
    'Building the project',
    'Installing dependencies',
    'Checking the code',
    'Browsing the internet',
    'Updating the project history',
    'Deleting files',
    'Organizing files',
    'Running a script',
    'Running a command',
    'Checking the project history',
    'Searching files',
    'Reading files',
  ];
  return order.find((phrase) => found.has(phrase)) ?? 'Running a command';
}

function humanName(name: string): string | null {
  const words = name
    .replace(/^fauve-/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return cleanStatus(words.charAt(0).toUpperCase() + words.slice(1));
}

export function toolStatus(title: string, kind: unknown, rawInput?: unknown): string | null {
  const described = describedStatus(rawInput);
  if (described !== null) {
    return described;
  }
  const command = commandOf(record(rawInput)?.['command']) ?? titleCommand(title, kind);
  if (command !== null) {
    return commandStatus(command);
  }
  const clean = cleanStatus(title);
  if (clean === null) {
    return null;
  }
  const name = mcpToolName.exec(clean)?.[1] ?? clean;
  if (bareToolName.test(name)) {
    if (browserTool.test(name)) {
      return 'Browsing the web';
    }
    const known =
      toolPhrases.get(name.toLowerCase().replace(/[_-]/g, '')) ??
      (typeof kind === 'string' ? kindPhrases.get(kind) : undefined);
    return known ?? humanName(name);
  }
  const byKind = typeof kind === 'string' ? kindPhrases.get(kind) : undefined;
  if (byKind !== undefined) {
    return byKind;
  }
  return looksTechnical(clean) ? workingStatus : clean;
}

export type StatusLanguage = 'fr' | 'en';

const englishWords =
  /\b(?:the|and|is|are|you|your|what|please|can|could|how|why|with|my|this|that|hello|hi|hey|thanks|check|find|show|tell|do|does|it|of|to|for)\b/gi;
const frenchWords =
  /\b(?:le|la|les|des|est|et|tu|vous|que|qui|pour|avec|mon|ma|mes|je|une|un|du|peux|quoi|comment|pourquoi|merci|bonjour|salut|ton|ta|tes|sur|dans|pas|ce|cette|il|elle|fais|regarde)\b/gi;

export function statusLanguage(text: string): StatusLanguage {
  const english = text.match(englishWords)?.length ?? 0;
  const french = (text.match(frenchWords)?.length ?? 0) + (/[éèêàùçôœ]/i.test(text) ? 2 : 0);
  return english > french ? 'en' : 'fr';
}

const frenchPhrases: ReadonlyMap<string, string> = new Map(
  Object.entries({
    [reasoningStatus]: 'Réflexion',
    [workingStatus]: 'Au travail…',
    'Browsing the internet': 'Consultation du web',
    'Browsing the web': 'Navigation web',
    'Searching the web': 'Recherche sur le web',
    'Running a command': "Exécution d'une commande",
    'Running tools': "Exécution d'outils",
    'Running a script': "Exécution d'un script",
    'Reading a file': "Lecture d'un fichier",
    'Reading files': 'Lecture des fichiers',
    'Writing a file': 'Modification du code',
    'Editing a file': 'Modification du code',
    'Deleting a file': "Suppression d'un fichier",
    'Deleting files': 'Suppression de fichiers',
    'Moving a file': "Déplacement d'un fichier",
    'Organizing files': 'Rangement des fichiers',
    'Searching files': 'Recherche dans le code',
    'Looking through files': 'Parcours des fichiers',
    'Planning the steps': 'Planification des étapes',
    'Handing off a task': "Délégation d'une tâche",
    'Loading a skill': "Chargement d'une compétence",
    'Preparing a question': "Préparation d'une question",
    'Switching mode': 'Changement de mode',
    'Talking with another agent': 'Échange avec un autre agent',
    'Running the tests': 'Lancement des tests',
    'Building the project': 'Compilation du projet',
    'Installing dependencies': 'Installation des dépendances',
    'Checking the code': 'Vérification du code',
    'Checking the project history': "Consultation de l'historique du projet",
    'Updating the project history': "Mise à jour de l'historique du projet",
    'Compacting context': 'Compactage du contexte',
  }),
);

export function localizedStatus(status: string, language: StatusLanguage): string {
  if (language === 'en') {
    return status;
  }
  const asking = /^Asking (.+)$/.exec(status)?.[1];
  if (asking !== undefined) {
    return cutAtWord(`Échange avec ${asking}`, maxStatus);
  }
  return frenchPhrases.get(status) ?? status;
}

export type StatusSplit = { readonly status: string | null; readonly text: string };

export function leadingStatus(): {
  push(chunk: string): StatusSplit;
  end(): StatusSplit;
} {
  let held = '';
  let decided = false;
  let trimming = false;
  const pass = (text: string): StatusSplit => {
    decided = true;
    held = '';
    return { status: null, text };
  };
  return {
    push(chunk) {
      if (decided) {
        const text = trimming ? chunk.replace(/^[\r\n]+/, '') : chunk;
        trimming = trimming && text.length === 0;
        return { status: null, text };
      }
      held += chunk;
      const start = held.trimStart();
      const head = start.slice(0, prefixLength).toUpperCase();
      if (!startsMarker(head)) {
        return pass(held);
      }
      const newline = start.indexOf('\n');
      if (!markerAt.test(start) || newline === -1) {
        return start.length > maxHeld ? pass(held) : { status: null, text: '' };
      }
      decided = true;
      held = '';
      const text = start.slice(newline + 1).replace(/^[\r\n]+/, '');
      trimming = text.length === 0;
      return { status: cleanStatus(start.slice(0, newline).replace(markerAt, '')), text };
    },
    end() {
      if (decided) {
        return { status: null, text: '' };
      }
      const start = held.trimStart();
      if (markerAt.test(start)) {
        decided = true;
        held = '';
        return { status: cleanStatus(start.replace(markerAt, '')), text: '' };
      }
      return pass(held);
    },
  };
}
