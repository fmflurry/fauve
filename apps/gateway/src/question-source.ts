import { lookup } from 'node:dns';
import { get } from 'node:https';
import { isIP } from 'node:net';
import { browserExcerpt } from './browser-excerpt.js';
import { fenced } from './browser-mcp.js';
import { isPrivateAddress } from './private-target.js';
import { printable } from './printable.js';

export function questionUrl(value: string): URL | null {
  if (
    value.length > 300 ||
    !/^https:\/\/[a-zA-Z\d.-]+(?:\/[\p{L}\p{M}\p{N}_./()~%-]*)?$/u.test(value)
  )
    return null;
  const url = URL.parse(value);
  if (
    !url ||
    url.href.length > 300 ||
    !url.hostname.includes('.') ||
    isIP(url.hostname) ||
    /\.(?:local|internal|localhost|home|lan|test|invalid)$/.test(url.hostname)
  )
    return null;
  return url;
}

async function getPage(url: URL, signal: AbortSignal): Promise<string> {
  const maxBytes = 512 * 1024;
  return new Promise((resolve, reject) => {
    const req = get(
      url,
      {
        signal,
        agent: false,
        headers: {
          'User-Agent': 'Fauve',
          Accept: 'text/html',
        },
        lookup: (hostname, options, callback) => {
          lookup(hostname, { all: true }, (error, addresses) => {
            if (
              error ||
              !addresses.length ||
              addresses.some(({ address }) => isPrivateAddress(address))
            ) {
              callback(error ?? Error('Private destination'), '', 0);
            } else if (options.all) callback(null, addresses);
            else callback(null, addresses[0]!.address, addresses[0]!.family);
          });
        },
      },
      (response) => {
        if (
          response.statusCode !== 200 ||
          !response.headers['content-type']?.startsWith('text/html')
        ) {
          response.destroy();
          resolve('');
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => resolve(Buffer.concat(chunks).toString('utf8'));
        response.on('data', (data: Buffer) => {
          chunks.push(data.subarray(0, maxBytes - size));
          size += data.length;
          if (size >= maxBytes) {
            finish();
            response.destroy();
          }
        });
        response.once('end', finish);
        response.once('error', reject);
      },
    );
    req.once('error', reject);
  });
}

const excluded = new Set([
  'style',
  'script',
  'noscript',
  'nav',
  'footer',
  'form',
  'svg',
  'template',
]);
const blocks = new Set(['br', 'p', 'h1', 'h2', 'h3', 'tr', 'li', 'div']);
const inline = new Set(['td', 'th', 'span', 'a']);

type Region = { depth: number; start: number; end?: number };

export async function excerpt(html: string, focus: string) {
  // Keep the first visible main region, falling back to body or the whole fragment.
  // Streaming the bounded response avoids building or mutating an untrusted DOM.
  const { Parser } = await import('htmlparser2');
  let text = '';
  let depth = 0;
  let hidden = 0;
  let main: Region | undefined;
  let body: Region | undefined;
  new Parser({
    onopentag(name, attrs) {
      depth++;
      if (hidden) return;
      if (
        excluded.has(name) ||
        Object.hasOwn(attrs, 'hidden') ||
        attrs['aria-hidden']?.toLowerCase() === 'true'
      ) {
        hidden = depth;
        return;
      }
      if (name === 'body') body ??= { depth, start: text.length };
      if (name === 'main' || name === 'article' || attrs['role'] === 'main')
        main ??= { depth, start: text.length };
    },
    ontext(data) {
      if (!hidden) text += data;
    },
    onclosetag(name) {
      if (!hidden) {
        if (blocks.has(name)) text += '\n';
        if (inline.has(name)) text += ' ';
        if (main?.depth === depth) main.end ??= text.length;
        if (body?.depth === depth) body.end ??= text.length;
      }
      if (hidden === depth) hidden = 0;
      depth--;
    },
  }).end(html);
  const region: Region | undefined = main ?? body;
  const content = text
    .slice(region?.start ?? 0, region?.end)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
  const lead = content.slice(0, 1200);
  return printable(
    content.length < 3000
      ? content
      : lead + ' … ' + browserExcerpt(content.slice(1200), focus).body,
  );
}

export async function questionSource(
  url: URL,
  focus: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted || !questionUrl(url.href)) return null;
  const timeout = AbortSignal.timeout(1500);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const html = await getPage(url, stop);
    if (!html || stop.aborted) return null;
    const body = await excerpt(html, focus);
    return body.length >= 40 && !stop.aborted ? url.href + '\n' + fenced(body, 'source') : null;
  } catch {
    return null;
  }
}
