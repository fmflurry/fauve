export type SidebarLinkState = 'checking' | 'connected' | 'unavailable';

export interface SidebarConnection {
  readonly name: string;
  readonly state: SidebarLinkState;
  readonly saved: boolean;
}

export function serverInitials(name: string): string {
  return name
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map((word) => /^\p{L}\p{M}*/u.exec(word)?.[0] ?? '')
    .filter((letter) => letter.length > 0)
    .slice(0, 2)
    .map((letter) => letter.toUpperCase())
    .join('');
}

export function serverDisplayName(displayName: string | null, savedName: string): string {
  const own = (displayName ?? '').trim();
  return own.length > 0 ? own : savedName.trim();
}

export function sidebarConnection(
  serverName: string | null,
  status: string | null,
  displayName: string | null = null,
): SidebarConnection {
  const saved = serverName !== null;
  const trimmed = serverName === null ? '' : serverDisplayName(displayName, serverName);
  let state: SidebarLinkState = 'unavailable';
  if (status === null) {
    state = 'checking';
  } else if (status.startsWith('Connected to ')) {
    state = 'connected';
  }
  return {
    name: trimmed.length > 0 ? trimmed : 'Gateway',
    state,
    saved,
  };
}
