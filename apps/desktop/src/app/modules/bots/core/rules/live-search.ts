function normalize(words: string) {
  return words.toLowerCase().replaceAll('’', "'").replace(/\s+/gu, ' ').trim();
}

export function searchAnnouncement(reply: string) {
  const text = normalize(reply);
  if (/[?«»"“”]|\b(?:si|sauf|if|unless|would|could)\b/u.test(text)) return undefined;
  if (
    /^(?:(?:d'accord|oui|entendu|ok)[,.!] )?je (?:lance|démarre|fais) (?:une|la) recherche\b/u.test(
      text,
    )
  )
    return 'fr';
  if (
    /^(?:(?:ok(?:ay)?|sure)[,.!] )?i(?:'m| am) (?:starting a search|searching for|looking up)\b/u.test(
      text,
    )
  )
    return 'en';
  return undefined;
}

// Only a self-contained request from the caller can disambiguate a missed search.
export function explicitSearch(words: string): boolean {
  const text = normalize(words)
    .replace(/[.!?]$/u, '')
    .trim();
  const topic =
    /^(?:cherche|(?:fais|lance) une recherche sur|(?:peux-tu|tu peux|pourrais-tu) (?:chercher|rechercher|(?:faire|lancer) une recherche sur)|(?:(?:can|could) you |please )?(?:search for|look up)) (.+)$/u.exec(
      text,
    )?.[1];
  if (!topic || !/^[\p{L}\p{N}][\p{L}\p{N} '-]+$/u.test(topic)) return false;
  if (/^(?:ça|cela|ceci|quoi|it|that|this|what)$/u.test(topic)) return false;
  return !/\b(?:si|mais|non|pas|annule|attends|sauf|puis|et|ensuite|if|unless|but|not|never|cancel|wait|stop|instead|don't|and|then)\b/u.test(
    topic,
  );
}
