import { TestBed } from '@angular/core/testing';
import { firstValueFrom, toArray } from 'rxjs';
import { BrowserLiveAdapter } from '@/modules/bots/infrastructure/adapters/browser-live.adapter';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

function streamResponse(body: string): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

describe('BrowserLiveAdapter', () => {
  it('reads frames and the browser tabs out of one stream, and skips what it does not know', async () => {
    const body = [
      'data: {"type":"browser.tabs","tabs":[{"id":"tab-1","title":"Happening now.","url":"https://x.com/"}],"activeId":"tab-1"}',
      '',
      'data: {"type":"browser.frame","jpeg":"QUJD","url":"https://x.com/","tabId":"tab-1"}',
      '',
      'data: {"type":"browser.future"}',
      '',
      ': ping',
      '',
    ].join('\n\n');
    TestBed.configureTestingModule({
      providers: [
        BrowserLiveAdapter,
        { provide: GatewayEndpoint, useValue: { getStream: async () => streamResponse(body) } },
      ],
    });
    const events = await firstValueFrom(
      TestBed.inject(BrowserLiveAdapter).live('bot-a').pipe(toArray()),
    );
    expect(events).toEqual([
      {
        type: 'tabs',
        tabs: [{ id: 'tab-1', title: 'Happening now.', url: 'https://x.com/' }],
        activeId: 'tab-1',
      },
      { type: 'frame', jpeg: 'QUJD', url: 'https://x.com/', tabId: 'tab-1' },
    ]);
  });

  it('preserves the permanent unsupported error and its host-side remedy', async () => {
    TestBed.configureTestingModule({
      providers: [
        BrowserLiveAdapter,
        {
          provide: GatewayEndpoint,
          useValue: {
            getStream: async () =>
              new Response(
                JSON.stringify({
                  error: {
                    code: 'browser_live_unsupported',
                    message: 'Set FAUVE_BROWSER_DRIVER=playwright on the gateway host',
                  },
                }),
                { status: 409 },
              ),
          },
        },
      ],
    });
    await expect(
      firstValueFrom(TestBed.inject(BrowserLiveAdapter).live('bot-a')),
    ).rejects.toMatchObject({
      code: 'browser_live_unsupported',
      message: 'Set FAUVE_BROWSER_DRIVER=playwright on the gateway host',
    });
  });
});
