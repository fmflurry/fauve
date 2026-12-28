export const connectionsStorageKey = 'fauve.connections';
export const legacyUrlKey = 'fauve.gatewayUrl';
export const legacyTokenKey = 'fauve.gatewayToken';
export const defaultGatewayUrl = 'http://127.0.0.1:4937';

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ConnectionRecord {
  id: string;
  name: string;
  url: string;
}

export interface ConnectionBook {
  activeId: string | null;
  connections: ConnectionRecord[];
}

export interface LegacyImport {
  id: string;
  secret: string;
}

export interface LegacyMigration {
  book: ConnectionBook;
  imported: LegacyImport | null;
  clearUrl: boolean;
  clearToken: boolean;
}

export function emptyBook(): ConnectionBook {
  return { activeId: null, connections: [] };
}

export function connectionNameFromUrl(url: string): string {
  try {
    const host = new URL(url).host.trim().slice(0, 40);
    return host.length > 0 ? host : 'Gateway';
  } catch {
    return 'Gateway';
  }
}

export function normalizeUrl(url: string): string {
  const trimmed = url.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 300) : defaultGatewayUrl;
}

export function normalizeName(name: string, url: string): string {
  const trimmed = name.trim().slice(0, 40);
  return trimmed.length > 0 ? trimmed : connectionNameFromUrl(url);
}

export function parseBook(raw: string | null): ConnectionBook {
  if (raw === null || raw.trim().length === 0) {
    return emptyBook();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyBook();
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return emptyBook();
  }
  const record = parsed as { activeId?: unknown; connections?: unknown };
  if (!Array.isArray(record.connections)) {
    return emptyBook();
  }
  const connections: ConnectionRecord[] = [];
  for (const item of record.connections) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const row = item as { id?: unknown; name?: unknown; url?: unknown };
    if (typeof row.id !== 'string' || !idPattern.test(row.id)) {
      continue;
    }
    if (typeof row.url !== 'string' || row.url.trim().length === 0) {
      continue;
    }
    if (connections.some((existing) => existing.id === row.id)) {
      continue;
    }
    const url = normalizeUrl(row.url);
    connections.push({
      id: row.id,
      name: normalizeName(typeof row.name === 'string' ? row.name : '', url),
      url,
    });
  }
  const activeId =
    typeof record.activeId === 'string' && connections.some((item) => item.id === record.activeId)
      ? record.activeId
      : (connections[0]?.id ?? null);
  return { activeId, connections };
}

export function serializeBook(book: ConnectionBook): string {
  return JSON.stringify({
    activeId: book.activeId,
    connections: book.connections.map((item) => ({
      id: item.id,
      name: item.name,
      url: item.url,
    })),
  });
}

export function needsConnectPrompt(savedCount: number, status: string | null): boolean {
  if (savedCount === 0) {
    return true;
  }
  if (status === null) {
    return false;
  }
  return !status.startsWith('Connected to ');
}

export function migrateLegacy(
  book: ConnectionBook,
  legacyUrl: string | null,
  legacyToken: string | null,
  id: string,
): LegacyMigration {
  const clearToken = legacyToken !== null;
  const secret = legacyToken?.trim() ?? '';
  if (book.connections.length > 0) {
    const target = book.activeId;
    return {
      book,
      imported: target !== null && secret.length > 0 ? { id: target, secret } : null,
      clearUrl: false,
      clearToken,
    };
  }
  const url = legacyUrl?.trim() ?? '';
  if (url.length === 0 && secret.length === 0) {
    return { book, imported: null, clearUrl: legacyUrl !== null, clearToken };
  }
  const normalized = normalizeUrl(url.length > 0 ? url : defaultGatewayUrl);
  return {
    book: {
      activeId: id,
      connections: [{ id, name: connectionNameFromUrl(normalized), url: normalized }],
    },
    imported: secret.length > 0 ? { id, secret } : null,
    clearUrl: legacyUrl !== null,
    clearToken,
  };
}

export function activeRecord(book: ConnectionBook): ConnectionRecord | null {
  return book.connections.find((item) => item.id === book.activeId) ?? null;
}

export function insertConnection(book: ConnectionBook, record: ConnectionRecord): ConnectionBook {
  const connections = [...book.connections.filter((item) => item.id !== record.id), record];
  return { activeId: book.activeId ?? record.id, connections };
}

export function updateConnection(book: ConnectionBook, record: ConnectionRecord): ConnectionBook {
  return {
    activeId: book.activeId,
    connections: book.connections.map((item) => (item.id === record.id ? record : item)),
  };
}

export function removeConnection(book: ConnectionBook, id: string): ConnectionBook {
  const connections = book.connections.filter((item) => item.id !== id);
  const activeId = book.activeId === id ? (connections[0]?.id ?? null) : book.activeId;
  return { activeId, connections };
}

export function activateConnection(book: ConnectionBook, id: string): ConnectionBook {
  if (!book.connections.some((item) => item.id === id)) {
    return book;
  }
  return { activeId: id, connections: book.connections };
}
