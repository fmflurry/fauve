export const defaultGatewayUrl = 'http://127.0.0.1:4937';

export function normalizeGatewayUrl(input: string): string {
  const typed = input.trim();
  const withScheme =
    typed.length === 0
      ? defaultGatewayUrl
      : /^[a-z][a-z0-9+.-]*:\/\//i.test(typed)
        ? typed
        : `http://${typed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('This is not a gateway address');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.hostname.length === 0) {
    throw new Error('The gateway address must start with http:// or https://');
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new Error('The gateway address takes no user, query, or fragment');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export function gatewayOriginPattern(baseUrl: string): string {
  const url = new URL(baseUrl);
  return `${url.protocol}//${url.hostname}/*`;
}
