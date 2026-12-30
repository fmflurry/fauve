import { coderChoices, type CoderChoices, type CodeTarget } from '@fauve/shared';

// Never translate an alias to "latest". A versioned name needs an exact,
// unique ID or display name in the worker's own session.
function modelName(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^claude[ -](?=opus|sonnet|haiku|fable)/, '')
    .replace(/[ .]/g, '-');
}

export function matchesModel(request: string, id: string, label: string) {
  return (
    request === id ||
    modelName(request) === modelName(label) ||
    (/^(?:opus|sonnet|haiku|fable)-\d/.test(modelName(request)) &&
      modelName(request) === modelName(id))
  );
}

export function requestedModel(value: string) {
  return value.replace(
    /^(?:claude )?(opus|sonnet|haiku|fable) (\d+(?:\.\d+)*)$/i,
    (_, family: string, version: string) => family.toLowerCase() + '-' + version,
  );
}

function agentId(value: string) {
  return value
    .toLowerCase()
    .replace(/^claude[ -]code$/, 'claude')
    .replace(/^mistral[ -]vibe$/, 'vibe');
}

export class CodeChoiceError extends Error {}

/** What an agent answered when it gave a cause, otherwise the message. Mask it before cleaning it. */
export function failureCause(error: unknown): string {
  const { cause, message } = error instanceof Error ? error : new Error(String(error));
  // Without the name and password an address can carry.
  return (typeof cause === 'string' ? cause : message).replace(/\/\/[^\s/@]+@/g, '//');
}

// Only read execution directives in the source request. In particular never
// scan a generated board prompt, a previous worker report or a tool brief.
export function requestedChoices(
  text: string,
  machines: readonly string[] = [],
): CoderChoices & { useHarness?: boolean; ship?: boolean } {
  const values: Record<string, string | boolean> = {};
  function add(key: string, value: string | boolean) {
    if (values[key] !== undefined && values[key] !== value)
      throw new CodeChoiceError('Conflicting Coder settings for ' + key + '.');
    values[key] = value;
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let continued: boolean = false;
  for (const line of lines) {
    const command = /^\s*\/(?:code|ship)\s+(?:\[[^\]]+\]\s*)?(.*)$/i.exec(line);
    const continuation: boolean = continued && line.trimStart().startsWith('--');
    let args: string = command?.[1] ?? (continuation ? line.trimStart() : '');
    const hasFlags = args.startsWith('--');
    let literal = false;
    while (args.startsWith('--')) {
      if (/^--(?:\s|$)/.test(args)) {
        literal = true;
        args = args.slice(2).trimStart();
        break;
      }
      const match =
        /^--(acp|agent|model|effort|reasoning-effort|thinking|machine|location)(?:=|\s+)(?:"([^"]+)"|([^\s]+))(?:\s+|$)/.exec(
          args,
        );
      const flag = /^--(no-)?(tmux|harness|ship)(?:\s|$)/.exec(args);
      if (flag) {
        add(flag[2] === 'harness' ? 'useHarness' : flag[2]!, !flag[1]);
        args = args.slice(flag[0].length).trimStart();
        continue;
      }
      if (!match) throw new CodeChoiceError('Invalid Coder option. Check the execution settings.');
      const key = match[1]!
        .replace(/^(reasoning-effort|thinking)$/, 'effort')
        .replace('acp', 'agent');
      const value = match[2] ?? match[3]!;
      add(key, key === 'agent' ? agentId(value) : key === 'model' ? requestedModel(value) : value);
      args = args.slice(match[0].length);
    }
    continued =
      !!(command || continued) && !literal && !(command || continuation ? args : line).trim();
    if (hasFlags && !args.trim() && lines.length === 1)
      throw new CodeChoiceError('Provide a coding task after the execution settings.');
    if (literal) continue;
    const source = command || continuation ? args : line;
    // Bare words in the task ("fix the model picker", "best effort")
    // aren't directives. Accept a field at a boundary or an explicit assignment.
    const directive =
      /(?:^|[,;])\s*(?:modèle|model|(?:reasoning[ _-])?effort|acp)\b|\b(?:session|execution|exécution|run with|lance|utilise|use|coder)\b/i.test(
        source,
      );
    if (!command && !directive) continue;
    for (const match of source.matchAll(
      /\b(?:sur|on)\s+(?:(?:mon|my|le|the)\s+)?([^,;]+?)(?=\s+(?:une? session|a session|avec|with|pour|to)\b|[,;]|$)/gi,
    )) {
      const name = machines.find(
        (machine) => machine.toLowerCase() === match[1]!.trim().toLowerCase(),
      );
      if (name) add('machine', name);
      else if (
        /^(?:sur mon|on my)\s/i.test(match[0]) &&
        (/^\s+(?:une? session|a session)\b/i.test(source.slice(match.index + match[0].length)) ||
          /\b(?:launch|start|open|lance|démarre|ouvre)\s+(?:(?:une|a)\s+)?session\b[^,;]*$/i.test(
            source.slice(0, match.index),
          ))
      )
        throw new CodeChoiceError('Choose a configured Coder machine for this session.');
    }
    for (const m of source.matchAll(
      /\b(?:dans|avec|via|using|with|use|utilise|session)\s+(claude code|mistral vibe|codex|opencode|antigravity)\b/gi,
    ))
      add('agent', agentId(m[1]!));
    for (const m of source.matchAll(
      /\bclaude code[, ]+(?:(?:avec|with)\s+)?((?:opus|sonnet|haiku|fable) \d+(?:\.\d+)*)\b(?:\s+(?:en|on)\s+(low|medium|high|xhigh|ultra|max|minimal|none)\b)?/gi,
    )) {
      add('agent', 'claude');
      add('model', requestedModel(m[1]!));
      if (m[2]) add('effort', m[2].toLowerCase());
    }
    for (const m of source.matchAll(/\bacp\s*[:=]\s*(claude code|mistral vibe|[a-z][a-z0-9-]*)/gi))
      add('agent', agentId(m[1]!));
    for (const m of source.matchAll(
      /(?:[,;]\s*(?:modèle|model)\s+|\b(?:modèle|model)\s*[:=]\s*|\b(?:modèle|model)\s+(?=(?:claude |opus|sonnet|haiku|fable|gpt-)))((?:claude )?(?:opus|sonnet|haiku|fable)\s+\d+(?:\.\d+)*|[\w][\w.:/[\]-]*)/gi,
    ))
      add('model', requestedModel(m[1]!.replace(/\.$/, '')));
    for (const m of source.matchAll(
      /(?:(?:^|[,;])\s*(?:reasoning[ _-])?effort\s+|\b(?:reasoning[ _-])?effort\s*[:=]\s*|\beffort\s+(?=low|medium|high|xhigh|ultra|max|none|minimal))([\w-]+)/gi,
    ))
      add('effort', m[1]!.toLowerCase());
    if (/\b(?:en local|locally|on the gateway|sur la gateway)\b/i.test(source))
      add('location', 'gateway');
    if (/\b(?:dans le cloud|in the cloud)\b/i.test(source)) add('location', 'cloud');
    if (/\b(?:avec|via|sous|with|in|dans) tmux\b/i.test(source)) add('tmux', true);
  }
  // Elsewhere an option is task text. A refusal to publish counts wherever the owner wrote it,
  // whatever dashes the keyboard put in it.
  if (/(?:[\p{Pd}−]{2}|[—–―−])no[\p{Pd}−]ship(?!-?[\p{L}\p{N}])/iu.test(text)) add('ship', false);
  const { useHarness, ship, ...settings } = values;
  const parsed = coderChoices.safeParse(settings);
  if (!parsed.success) throw new CodeChoiceError('Invalid Coder execution settings.');
  return {
    ...parsed.data,
    ...(typeof useHarness === 'boolean' ? { useHarness } : {}),
    ...(typeof ship === 'boolean' ? { ship } : {}),
  };
}

export function resolveChoices(target: CodeTarget, owner: CoderChoices, tool: CoderChoices) {
  for (const key of ['agent', 'location', 'machine', 'model', 'effort', 'tmux'] as const) {
    const required = owner[key] ?? (key === 'tmux' ? undefined : target[key]);
    if (tool[key] !== undefined && required !== undefined && tool[key] !== required)
      throw new CodeChoiceError('Coder request conflicts with the selected ' + key + '.');
  }
  const choice = { ...tool, ...owner };
  for (const key of ['agent', 'location', 'machine'] as const) {
    if (choice[key] !== undefined && target[key] !== choice[key])
      throw new CodeChoiceError(
        'Choose a destination matching the requested ' + key + ' (' + choice[key] + ').',
      );
  }
  if (choice.tmux && target.location !== 'gateway')
    throw new CodeChoiceError('tmux requires a gateway destination.');
  return {
    ...target,
    model: choice.model ?? target.model,
    effort: choice.effort ?? target.effort,
    tmux: choice.tmux,
  };
}
