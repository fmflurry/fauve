import type { Page } from '@playwright/test';

declare global {
  interface Window {
    fauveStream?: {
      push(event: object): void;
      close(): void;
      readonly request: { readonly botId: string; readonly content: string } | null;
    };
  }
}

export async function holdChatStream(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const realFetch = window.fetch.bind(window);
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    let request: { botId: string; content: string } | null = null;
    const encoder = new TextEncoder();
    window.fauveStream = {
      push: (event) => controller?.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)),
      close: () => controller?.close(),
      get request() {
        return request;
      },
    };
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const match = /\/v1\/bots\/([^/]+)\/messages$/.exec(new URL(url).pathname);
      if (match?.[1] === undefined || (init?.method ?? 'GET') !== 'POST') {
        return realFetch(input, init);
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
      request = { botId: decodeURIComponent(match[1]), content: body.content ?? '' };
      const stream = new ReadableStream<Uint8Array>({
        start: (opened) => {
          controller = opened;
        },
      });
      return Promise.resolve(
        new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
      );
    };
  });
}
