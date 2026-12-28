const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function inferDesktopMode(url: string): 'host' | 'client' {
  try {
    const hostname = new URL(url).hostname;
    if (loopbackHosts.has(hostname)) {
      return 'host';
    }
  } catch {
    return 'client';
  }
  return 'client';
}
