import { secretVariants, type ChatMessage } from '@fauve/shared';

// Match an entire utterance. A short message may still be a task or an answer.
export function greeting(text: string): boolean {
  return /^(?:test|ping|bonjour|salut|coucou|hello|hi|bonsoir)[.!? ]*$/i.test(text.trim());
}

export function standaloneGreeting(message: ChatMessage): boolean {
  return (
    !message.spoken &&
    !message.replyToId &&
    !message.screenshotId &&
    !message.attachments?.length &&
    greeting(message.content)
  );
}

// Allow just the opening line of a conversational reply. Never render Markdown,
// action lines, structured data or arbitrary progress as a streaming draft.
export function greetingPreview(message: string): string | undefined {
  const first = message.trimStart().split(/\r?\n/, 1)[0]?.trim();
  if (
    !first ||
    first.length > 200 ||
    !/^(?:salut|bonjour|hello|hi|coucou|bonsoir|pong|test reçu|bien reçu|ça (?:marche|fonctionne)|je suis là|message reçu|test received|message received)(?!\p{L})/iu.test(
      first,
    )
  )
    return;
  if (!/^[\p{L}\p{M} ,.!?«»“”'’"–—:-]+$/u.test(first)) return;
  return first;
}

// A short request for a definition, not an arbitrary short question. Keep
// personal references, live lookups and instructions on the full tool path.
export function definitionQuestion(content: string): boolean {
  if (content.length > 100 || /[\r\n]/.test(content)) return false;
  const text = content
    .trim()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('’', "'")
    .toLowerCase();
  const match =
    /^(?:(?:c'est quoi|qu'est[- ]ce que|que signifie|que veut dire|what is|what's|what does|define|definition de) +|qu'est[- ]ce qu')([a-z0-9][a-z0-9 '-]*)\s*\??$/.exec(
      text,
    );
  const subject = match?.[1]?.trim();
  if (
    !subject ||
    subject.split(/\s+/).length > 7 ||
    (/^what does /.test(text) && !subject.endsWith(' mean'))
  )
    return false;
  const reference =
    /\b(?:ca|ce|cette|ces|celui|celle|ici|mon|ma|mes|ton|ta|tes|nos|notre|moi|my|your|it|this|that|these|son|sa|ses|next|prochain\w*)\b/;
  const instruction =
    /\b(?:et|and|puis|ensuite|avec|with|pourquoi|comment|why|how|cherche|trouve|verifie|check|search|montre|show|sources?|sur|dans|pour|for|analys\w*|compar\w*|debug|corrige|ecris|write|erreur|error|bug|architecture)\b/;
  const lookup =
    /\b(?:prix|price|taux|cours|meteo|weather|heure|time|aujourd'hui|today|maintenant|now|actuel\w*|current|latest|dernier\w*|president|version|news|actualite\w*|meilleur\w*|best|date|score|\d{4})\b/;
  const sensitive =
    /\b(?:dose|traitement|medicament|posologie|medical\w*|symptom\w*|securite|security|juridique|impots?|tax|password|secret|token)\b/;
  return ![reference, instruction, lookup, sensitive].some((pattern) => pattern.test(subject));
}

export function standaloneDefinition(message: ChatMessage): boolean {
  return (
    !message.spoken &&
    !message.replyToId &&
    !message.screenshotId &&
    !message.attachments?.length &&
    definitionQuestion(message.content)
  );
}

// Only the first line reaches the plain-text activity row. A secret may
// straddle chunks or the preview limit. Hold any matching unfinished suffix.
export function definitionPreview(message: string, secrets: Iterable<string>): string | undefined {
  const raw =
    message
      .trimStart()
      .slice(0, 200)
      .split(/[\r\n]/, 1)[0] ?? '';
  const line = raw.replace(/\*\*/g, '').trim();
  if (
    !/^[\p{L}\p{M}\p{N} ,.!?。、「」！？،؟«»“”'’"–—()%-]+$/u.test(line) ||
    !/[\p{Ll}\p{Lo}]/u.test(line) ||
    line.length < 8 ||
    /^(?:session|status|remember|attach|learn skill|create bot|update bot|notify|no.reply|task status)\b/i.test(
      line,
    )
  )
    return;
  let safe = line.length;
  for (const value of [...secrets].flatMap((secret) =>
    secret.length < 4 ? [secret] : secretVariants(secret),
  )) {
    if (!value) continue;
    for (const text of [raw, line]) {
      if (text.includes(value)) return;
      for (let n = 1; n <= Math.min(value.length - 1, text.length); n++) {
        if (text.endsWith(value.slice(0, n))) {
          safe = Math.min(safe, text.slice(0, -n).replace(/\*\*/g, '').trimEnd().length);
        }
      }
    }
  }
  return safe >= 8 ? line.slice(0, safe) : undefined;
}
