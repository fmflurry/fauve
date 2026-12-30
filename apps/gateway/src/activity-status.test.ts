import { describe, expect, it } from 'vitest';
import {
  cleanStatus,
  commandStatus,
  describedStatus,
  localizedStatus,
  progressStatus,
  statusLanguage,
  workingStatus,
  leadingStatus,
  reasoningStatus,
  statusInstruction,
  toolStatus,
} from './activity-status.js';

function run(chunks: readonly string[]): { statuses: string[]; text: string } {
  const split = leadingStatus();
  const statuses: string[] = [];
  let text = '';
  for (const chunk of [...chunks.map((c) => split.push(c)), split.end()]) {
    if (chunk.status !== null) {
      statuses.push(chunk.status);
    }
    text += chunk.text;
  }
  return { statuses, text };
}

describe('leadingStatus', () => {
  it('takes a STATUS line at the very start off the reply, even split across chunks', () => {
    expect(
      run(['ST', 'ATUS: Vérification du statut', " de l'entreprise\nLa SAS est ", 'active.']),
    ).toEqual({
      statuses: ["Vérification du statut de l'entreprise"],
      text: 'La SAS est active.',
    });
  });

  it('leaves a reply with no STATUS line as it is', () => {
    expect(run(['Hel', 'lo there\nSTATUS: not a status'])).toEqual({
      statuses: [],
      text: 'Hello there\nSTATUS: not a status',
    });
    expect(run(['  Sta', 'tus quo'])).toEqual({ statuses: [], text: '  Status quo' });
  });

  it('handles a reply that is only a STATUS line, or ends while still undecided', () => {
    expect(run(['STATUS: Looking it up'])).toEqual({ statuses: ['Looking it up'], text: '' });
    expect(run(['STAT'])).toEqual({ statuses: [], text: 'STAT' });
    expect(run([''])).toEqual({ statuses: [], text: '' });
  });

  it('gives up holding text back after a long first line', () => {
    const long = `STATUS: ${'x'.repeat(400)}`;
    expect(run([long, '\nrest'])).toEqual({ statuses: [], text: `${long}\nrest` });
  });

  it('takes the marker in any case or in bold, and CRLF line ends', () => {
    expect(run(['Status: Looking\r', '\nHi'])).toEqual({ statuses: ['Looking'], text: 'Hi' });
    expect(run(['**STATUS:** Checking\r\n', '\r\nDone'])).toEqual({
      statuses: ['Checking'],
      text: 'Done',
    });
    expect(run(['**Bold** start'])).toEqual({ statuses: [], text: '**Bold** start' });
  });

  it('drops an empty status but still hides its line', () => {
    expect(run(['STATUS:   \nHi'])).toEqual({ statuses: [], text: 'Hi' });
  });
});

describe('toolStatus', () => {
  it('turns the raw shell call the owner saw into a plain phrase (ADR 0250)', () => {
    const raw =
      'bash: cd /Users/dev-user/fauve && ls apps && cat apps/gateway/src/paused-approvals.ts';
    expect(toolStatus(raw, 'execute')).toBe('Reading files');
    expect(toolStatus(raw, 'other')).toBe('Reading files');
    expect(toolStatus(raw, undefined)).toBe('Reading files');
    expect(localizedStatus(toolStatus(raw, 'execute') ?? '', 'fr')).toBe('Lecture des fichiers');
    expect(
      toolStatus(
        'bash: cd /Users/dev-user/fauve && ls apps && cat apps/gateway/src/paused-approva…',
        'execute',
      ),
    ).toBe('Reading files');
  });

  it('says what a bare tool name does', () => {
    expect(toolStatus('webfetch', 'fetch')).toBe('Browsing the internet');
    expect(toolStatus('shell', 'execute')).toBe('Running a command');
    expect(toolStatus('WebSearch', undefined)).toBe('Searching the web');
    expect(toolStatus('apply_patch', 'edit')).toBe('Editing a file');
    expect(toolStatus('execute', 'other')).toBe('Running tools');
    expect(toolStatus('think', 'other')).toBe(reasoningStatus);
  });

  it('falls back to the kind, then to the readable name', () => {
    expect(toolStatus('remove', 'delete')).toBe('Deleting a file');
    expect(toolStatus('gmail_search', undefined)).toBe('Gmail search');
    expect(toolStatus('createCalendarEvent', 'other')).toBe('Create calendar event');
  });

  it('reads MCP tool ids, browser tools, and ask_bot as what they do', () => {
    expect(toolStatus('mcp__apple-apps__mail_search', 'other')).toBe('Mail search');
    expect(toolStatus('mcp__fauve-bots__ask_bot', 'other')).toBe('Talking with another agent');
    expect(toolStatus('fauve-browser_open_page', 'other')).toBe('Browsing the web');
    expect(toolStatus('browser_click', undefined)).toBe('Browsing the web');
  });

  it('never answers an inherited key of the lists, and keeps the 80 cap', () => {
    expect(toolStatus('constructor', 'other')).toBe('Constructor');
    expect(toolStatus('Con-Structor', undefined)).toBe('Con structor');
    for (const kind of ['constructor', 'toString', '__proto__', 'hasOwnProperty', {}, 42]) {
      expect(toolStatus('probe', kind)).toBe('Probe');
    }
    expect([...(toolStatus('x'.repeat(200), undefined) ?? '')]).toHaveLength(80);
  });

  it('reads a thinking tool with an unlisted name as reasoning', () => {
    expect(toolStatus('ponder', 'think')).toBe(reasoningStatus);
  });

  it('names the kind instead of a title that carries a path, a command, or a URL', () => {
    expect(toolStatus('Read notes.md\u0007', 'read')).toBe('Reading a file');
    expect(toolStatus('Read /Users/dev-user/fauve/README.md', 'read')).toBe('Reading a file');
    expect(toolStatus('Edit `apps/gateway/src/server.ts`', 'edit')).toBe('Editing a file');
    expect(toolStatus('grep -rn "foo" src', 'search')).toBe('Searching files');
    expect(toolStatus('Fetch https://example.com/a?b=1', 'fetch')).toBe('Browsing the internet');
    expect(toolStatus('`ls -la`', 'execute')).toBe('Reading files');
    expect(toolStatus('$ pnpm --filter @fauve/gateway test', 'execute')).toBe('Running the tests');
    expect(toolStatus('{"query":"x"}', 'other')).toBe(workingStatus);
    expect(toolStatus('Open ~/Library/Preferences', undefined)).toBe(workingStatus);
    expect(toolStatus('​', 'read')).toBeNull();
  });

  it('keeps a plain title that says what is done, cut at a word', () => {
    expect(toolStatus('Checking the weather in Lyon', 'other')).toBe(
      'Checking the weather in Lyon',
    );
    const long = toolStatus(`Checking ${'every calendar of the family '.repeat(5)}`, 'other');
    expect(long).toMatch(/ family…$|of…$|the…$|calendar…$|every…$/);
    expect([...(long ?? '')].length).toBeLessThanOrEqual(80);
    expect(long).not.toMatch(/\s…$/);
  });

  it("uses a shell call's description, else what its command line does", () => {
    expect(toolStatus('bash', 'execute', { command: 'ls', description: 'List the apps' })).toBe(
      'List the apps',
    );
    expect(
      toolStatus('bash', 'execute', {
        command: 'cat apps/gateway/src/x.ts',
        description: 'Read apps/gateway/src/x.ts',
      }),
    ).toBe('Reading files');
    expect(
      toolStatus('shell', 'execute', { command: ['bash', '-lc', 'pnpm install && pnpm build'] }),
    ).toBe('Building the project');
  });
});

describe('commandStatus', () => {
  it('names the weightiest step of a command line by its programs only', () => {
    expect(commandStatus('cd /x && ls apps && cat a.ts')).toBe('Reading files');
    expect(commandStatus('rg -n approval apps | head -20')).toBe('Searching files');
    expect(commandStatus('ls && pnpm vitest run')).toBe('Running the tests');
    expect(commandStatus('NODE_ENV=prod sudo npm install -g x')).toBe('Installing dependencies');
    expect(commandStatus('pnpm lint')).toBe('Checking the code');
    expect(commandStatus('curl -s https://api.example.com')).toBe('Browsing the internet');
    expect(commandStatus('git status && git diff')).toBe('Checking the project history');
    expect(commandStatus('git add -A && git commit -m x')).toBe('Updating the project history');
    expect(commandStatus('rm -rf dist')).toBe('Deleting files');
    expect(commandStatus('mkdir -p a && cp b a/')).toBe('Organizing files');
    expect(commandStatus('python3 scripts/run.py')).toBe('Running a script');
    expect(commandStatus('ffmpeg -i a.mov b.mp4')).toBe('Running a command');
    expect(commandStatus('cd /x')).toBe('Running a command');
  });
});

describe('localizedStatus and statusLanguage', () => {
  it('follows the owner: French by default, English when the message reads as English', () => {
    expect(statusLanguage('Ma SAS est-elle active ?')).toBe('fr');
    expect(statusLanguage('ok')).toBe('fr');
    expect(statusLanguage('')).toBe('fr');
    expect(statusLanguage('Can you check the weather for me?')).toBe('en');
    expect(statusLanguage('Peux-tu regarder la météo ?')).toBe('fr');
  });

  it("writes every gateway phrase in French, and leaves the model's own words alone", () => {
    expect(localizedStatus('Reading a file', 'fr')).toBe("Lecture d'un fichier");
    expect(localizedStatus('Searching files', 'fr')).toBe('Recherche dans le code');
    expect(localizedStatus('Editing a file', 'fr')).toBe('Modification du code');
    expect(localizedStatus('Browsing the internet', 'fr')).toBe('Consultation du web');
    expect(localizedStatus('Browsing the web', 'fr')).toBe('Navigation web');
    expect(localizedStatus(reasoningStatus, 'fr')).toBe('Réflexion');
    expect(localizedStatus(workingStatus, 'fr')).toBe('Au travail…');
    expect(localizedStatus('Asking Docteur Golem', 'fr')).toBe('Échange avec Docteur Golem');
    expect(localizedStatus('Reading a file', 'en')).toBe('Reading a file');
    expect(localizedStatus('Run the gateway tests', 'fr')).toBe('Run the gateway tests');
  });

  it('has a French phrase for every phrase toolStatus or commandStatus can give', () => {
    const phrases = [
      toolStatus('webfetch', undefined),
      toolStatus('websearch', undefined),
      toolStatus('shell', undefined),
      toolStatus('execute', undefined),
      toolStatus('write', undefined),
      toolStatus('list', undefined),
      toolStatus('todowrite', undefined),
      toolStatus('task', undefined),
      toolStatus('skill', undefined),
      toolStatus('question', undefined),
      toolStatus('x', 'move'),
      toolStatus('x', 'switch_mode'),
      commandStatus('make'),
      commandStatus('git log'),
    ];
    for (const phrase of phrases) {
      expect(localizedStatus(phrase ?? '', 'fr')).not.toBe(phrase);
    }
  });
});

describe('cleanStatus', () => {
  it('keeps one short printable line', () => {
    expect(cleanStatus('  Checking‮ the​ company\u0007 ')).toBe('Checking the company');
    expect(cleanStatus('a\nb')).toBe('a b');
    expect([...(cleanStatus('é'.repeat(200)) ?? '')]).toHaveLength(80);
    expect(cleanStatus(`${'mot '.repeat(40)}`)).toBe(`${'mot '.repeat(19)}mot…`);
    expect(cleanStatus('​')).toBeNull();
  });

  it('keeps the plain answer after the STATUS line as reply text', () => {
    expect(
      run([
        'STATUS: Checking your inbox\n',
        "I'll check your inbox now.\n",
        'You have 3 new emails.',
      ]),
    ).toEqual({
      statuses: ['Checking your inbox'],
      text: "I'll check your inbox now.\nYou have 3 new emails.",
    });
  });
});

describe('statusInstruction', () => {
  it('never teaches an acknowledgment opener, and forbids one', () => {
    expect(statusInstruction).not.toContain('Yes, I can');
    expect(statusInstruction).not.toContain('Oui, je peux');
    expect(statusInstruction).not.toMatch(/whether you can do it/i);
    expect(statusInstruction).toMatch(/never open with an acknowledgment/i);
  });

  it('reserves an activity line for progress and the complete answer for the end', () => {
    expect(statusInstruction).toMatch(/send only one short line "STATUS:/i);
    expect(statusInstruction).toMatch(/complete answer, any requested attachments/i);
    expect(statusInstruction).toMatch(/never repeat/i);
  });

  it('asks for a message before a long step and a report at the end of every turn', () => {
    expect(statusInstruction).toMatch(/before your first tool call and when the goal/i);
    expect(statusInstruction).toMatch(/before a step that can take a while/i);
    expect(statusInstruction).toMatch(/end every turn with a message/i);
    expect(statusInstruction).toMatch(/never end a turn on a tool call/i);
    expect(statusInstruction).toMatch(/unless you were told to reply with exactly NO_REPLY/);
  });

  it('waits on outside events in short checks, so a message sent meanwhile is read', () => {
    expect(statusInstruction).toMatch(/reaches you only between two tool calls/i);
    expect(statusInstruction).toMatch(/in short checks of under a minute each/i);
  });

  it('answers a lookup from one web search instead of opening page after page', () => {
    expect(statusInstruction).toMatch(/run one web search and answer from its results/i);
    expect(statusInstruction).toMatch(/open a page only when the results do not answer/i);
    expect(statusInstruction).toMatch(/not from memory/i);
  });

  it('asks for a web search only from a golem that has one', () => {
    expect(statusInstruction).toMatch(/when you have a web search tool, for a question/i);
  });

  it('asks for a search only on what the agent answers itself, and never blesses unfinished work', () => {
    expect(statusInstruction).toMatch(/on the web that you answer yourself/i);
    expect(statusInstruction).not.toMatch(/under way/i);
  });
});

describe('progressStatus', () => {
  it('keeps the first short update without the selector, markdown or the next sentence', () => {
    expect(
      progressStatus('La carte de **Tanaris** est ouverte (`div.map-embed`). Je capture.'),
    ).toBe('La carte de Tanaris est ouverte.');
    expect(progressStatus('Je lis la fiche.\nATTACH: {"path":"map.png"}')).toBe('Je lis la fiche.');
    expect(progressStatus('browser_screenshot({selector: "#map"})')).toBeNull();
    expect(progressStatus('Voir https://example.com')).toBeNull();
    expect(progressStatus('Noted: Replying to my message:\n> earlier question')).toBeNull();
  });
});

describe('describedStatus', () => {
  it("reads a call's plain description and nothing else", () => {
    expect(describedStatus({ command: 'pnpm test', description: 'Run the tests' })).toBe(
      'Run the tests',
    );
    expect(describedStatus({ command: 'x', description: 'Build\u0007 the app' })).toBe(
      'Build the app',
    );
    expect([
      ...(describedStatus({ command: 'x', description: 'x'.repeat(200) }) ?? ''),
    ]).toHaveLength(80);
  });

  it('never shows code, an empty description, or a missing one', () => {
    expect(describedStatus({ command: 'x', description: 'const a = await b();' })).toBeNull();
    expect(describedStatus({ command: 'x', description: '() => run' })).toBeNull();
    expect(describedStatus({ command: 'x', description: '   ' })).toBeNull();
    expect(describedStatus({ command: 'x', description: 3 })).toBeNull();
    expect(describedStatus({ title: 'Dîner', description: 'Dîner avec Marie' })).toBeNull();
    expect(describedStatus({ command: 'ls' })).toBeNull();
    expect(describedStatus(['Run'])).toBeNull();
    expect(describedStatus(null)).toBeNull();
    expect(describedStatus('Run the tests')).toBeNull();
  });
});
