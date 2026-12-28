export function pairingOrigin(raw: string): string | null {
  try {
    if (!/^https:\/\/[^/?#\s@\\]+\/?$/i.test(raw.trim())) return null;
    const url = new URL(raw);
    if (
      url.origin.length > 300 ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/' ||
      /^(?:localhost\.?$|127\.|\[::1\]$|0\.0\.0\.0$)/.test(url.hostname)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function pairingLink(raw: string): { origin: string; code: string } | null {
  const match = /^(https:\/\/[^/?#]+)\/pair#([a-z2-9]{8})$/i.exec(raw.trim());
  if (!match?.[1] || !match[2]) return null;
  const origin = pairingOrigin(match[1]);
  return origin ? { origin, code: match[2].toUpperCase() } : null;
}
