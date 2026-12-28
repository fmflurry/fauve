import { z } from 'zod';

export const secretNamePattern = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const secretValueMaxLength = 4000;
export const secretsMax = 100;
export const secretGrantsMax = 200;
export const secretHostsMax = 4;
export const secretComputersMax = 4;

export const hookSecretPrefix = 'WEBHOOK_SECRET_';

export function hookSecretName(routineId: string): string {
  return `${hookSecretPrefix}${routineId.replaceAll('-', '').toUpperCase()}`;
}

const secretRef = /\{\{\s*secrets\.([A-Za-z_][A-Za-z0-9_]{0,63})\s*\}\}/g;

const secretName = z.string().regex(secretNamePattern);
const secretValue = z
  .string()
  .min(1)
  .max(secretValueMaxLength)
  .refine((value) =>
    [...value].every((char) => {
      const code = char.charCodeAt(0);
      return code === 9 || (code > 31 && code !== 127);
    }),
  );
const botIds = z
  .array(z.uuid())
  .max(secretGrantsMax)
  .refine((list) => new Set(list).size === list.length, 'duplicate golem');

const secretViewSchema = z.object({
  name: secretName,
  allGolems: z.boolean(),
  botIds: z.array(z.uuid()),
  updatedAt: z.iso.datetime(),
  routineId: z.uuid().optional(),
  origin: z.enum(['owner', 'form']).optional(),
  hosts: z.array(z.string()).optional(),
  computers: z.array(z.string()).optional(),
});

const secretListSchema = z.object({ secrets: z.array(secretViewSchema) });

const saveSecretRequestSchema = z
  .strictObject({
    value: secretValue.optional(),
    allGolems: z.boolean().optional(),
    botIds: botIds.optional(),
    hosts: z
      .array(z.string())
      .max(secretHostsMax)
      .refine((hosts) => hosts.length === 0 || secretHosts(hosts) !== null, 'bad host')
      .optional(),
    computers: z
      .array(z.string())
      .max(secretComputersMax)
      .refine((ids) => ids.length === 0 || secretComputers(ids) !== null, 'bad computer')
      .optional(),
  })
  .refine(
    (request) =>
      request.value !== undefined ||
      request.allGolems !== undefined ||
      request.botIds !== undefined ||
      request.hosts !== undefined ||
      request.computers !== undefined,
    'empty request',
  );

export type SecretView = z.infer<typeof secretViewSchema>;
export type SecretList = z.infer<typeof secretListSchema>;
export type SaveSecretRequest = z.infer<typeof saveSecretRequestSchema>;

export const parseSecretView = (value: unknown) => secretViewSchema.safeParse(value);
export const parseSecretList = (value: unknown) => secretListSchema.safeParse(value);
export const parseSaveSecretRequest = (value: unknown) => saveSecretRequestSchema.safeParse(value);

export function secretRefs(text: string): string[] {
  return [...new Set([...text.matchAll(secretRef)].map((match) => match[1] ?? ''))];
}

export type ResolvedSecrets = { ok: true; value: string } | { ok: false; missing: string[] };

export function resolveSecretRefs(
  text: string,
  values: ReadonlyMap<string, string>,
): ResolvedSecrets {
  const missing = secretRefs(text).filter((name) => !values.has(name));
  if (missing.length > 0) {
    return { ok: false, missing };
  }
  return {
    ok: true,
    value: text.replace(secretRef, (_whole, name: string) => values.get(name) ?? ''),
  };
}

const redactMinLength = 4;
const encodedMinLength = 6;

const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += base64Alphabet[(n >> 18) & 63];
    out += base64Alphabet[(n >> 12) & 63];
    out += b === undefined ? '=' : base64Alphabet[(n >> 6) & 63];
    out += c === undefined ? '=' : base64Alphabet[n & 63];
  }
  return out;
}

const toBase64Url = (text: string): string =>
  text.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export function secretVariants(value: string): string[] {
  if (value.length < redactMinLength) {
    return [];
  }
  const variants = new Set<string>([value]);
  const uri = encodeURIComponent(value);
  variants.add(uri);
  variants.add(uri.replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase()));
  variants.add(uri.replaceAll('%20', '+'));
  const bytes = new TextEncoder().encode(value);
  const whole = base64(bytes);
  variants.add(whole);
  variants.add(whole.replace(/=+$/, ''));
  variants.add(toBase64Url(whole));
  for (let offset = 0; offset < 3; offset += 1) {
    const shifted = new Uint8Array(offset + bytes.length);
    shifted.set(bytes, offset);
    const start = Math.ceil((offset * 8) / 6);
    const end = Math.floor(((offset + bytes.length) * 8) / 6);
    const core = base64(shifted).slice(start, end);
    if (core.length >= encodedMinLength) {
      variants.add(core);
      variants.add(toBase64Url(core));
    }
  }
  return [...variants].filter((variant) => variant.length >= redactMinLength);
}

export function maskedSecret(name: string): string {
  return `«secret ${name}, masked»`;
}

const secretRefText = (name: string): string => `{{secrets.${name}}}`;

export function redactSecrets(
  text: string,
  values: ReadonlyMap<string, string>,
  mark: (name: string) => string = secretRefText,
): string {
  const known = [...values].flatMap(([name, value]) =>
    secretVariants(value).map((variant) => [name, variant] as const),
  );
  known.sort((a, b) => b[1].length - a[1].length);
  let out = text;
  for (const [name, variant] of known) {
    out = out.split(variant).join(mark(name));
  }
  return out;
}

export function redactSecretValues(
  text: string,
  values: ReadonlyMap<string, string>,
): { readonly text: string; readonly names: readonly string[] } {
  const known = [...values]
    .filter(([, value]) => value.length >= redactMinLength)
    .sort((a, b) => b[1].length - a[1].length);
  if (known.length === 0) {
    return { text, names: [] };
  }
  const byValue = new Map<string, string>();
  for (const [name, value] of known) {
    if (!byValue.has(value)) {
      byValue.set(value, name);
    }
  }
  const pattern = new RegExp([...byValue.keys()].map(escapeRegExp).join('|'), 'g');
  const names = new Set<string>();
  const pieces = text.split(new RegExp(`(${secretRef.source})`, 'g'));
  const out: string[] = [];
  for (let at = 0; at < pieces.length; at += 1) {
    const piece = pieces[at] ?? '';
    if (at % 3 === 1) {
      out.push(piece);
      continue;
    }
    if (at % 3 === 2) {
      continue;
    }
    out.push(
      piece.replace(pattern, (found) => {
        const name = byValue.get(found) ?? '';
        names.add(name);
        return `{{secrets.${name}}}`;
      }),
    );
  }
  return { text: out.join(''), names: [...names] };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const secretHostPattern =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function secretHost(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const host = value.trim().toLowerCase();
  return secretHostPattern.test(host) ? host : null;
}

export function secretHosts(value: unknown): string[] | null {
  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0 || list.length > secretHostsMax) {
    return null;
  }
  const hosts = list.map(secretHost);
  return hosts.every((host) => host !== null) ? [...new Set(hosts as string[])] : null;
}

export function mergedSecretHosts(stored: readonly string[], added: readonly string[]): string[] {
  const merged = [...new Set([...stored.filter((host) => !added.includes(host)), ...added])];
  return merged.slice(Math.max(0, merged.length - secretHostsMax));
}

const computerIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function secretComputer(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const id = value.trim().toLowerCase();
  return computerIdPattern.test(id) ? id : null;
}

export function secretComputers(value: unknown): string[] | null {
  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0 || list.length > secretComputersMax) {
    return null;
  }
  const ids = list.map(secretComputer);
  return ids.every((id) => id !== null) ? [...new Set(ids as string[])] : null;
}

export function mergedSecretComputers(
  stored: readonly string[],
  added: readonly string[],
): string[] {
  const merged = [...new Set([...stored.filter((id) => !added.includes(id)), ...added])];
  return merged.slice(Math.max(0, merged.length - secretComputersMax));
}

const golemSecretRequestSchema = z
  .strictObject({
    value: secretValue,
    hosts: z
      .array(z.string())
      .min(1)
      .max(secretHostsMax)
      .refine((hosts) => secretHosts(hosts) !== null, 'bad host')
      .optional(),
    computer: z
      .string()
      .refine((id) => secretComputer(id) !== null, 'bad computer')
      .optional(),
  })
  .refine(
    (request) => request.hosts === undefined || request.computer === undefined,
    'a host or a computer, not both',
  );
export type GolemSecretRequest = z.infer<typeof golemSecretRequestSchema>;
export const parseGolemSecretRequest = (value: unknown) =>
  golemSecretRequestSchema.safeParse(value);
