import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { consumeSseBuffer, type ChatMessage, type ServerEvent } from '@fauve/shared';
import { agentCatalog } from './agent-catalog.js';
import { samplePng } from './computer.js';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

type Started = { baseUrl: string; dir: string; workspace: string; attachments: string };

async function start(): Promise<Started> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-owner-files-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const workspace = path.join(dir, 'workspace');
  const attachments = path.join(dir, 'attachments');
  const server: Server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    agents: agentCatalog(
      { PATH: '', FAUVE_ACP_COMMAND: process.execPath, FAUVE_ACP_ARGS: JSON.stringify([fixture]) },
      path.join(dir, 'acp'),
    ),
    corsOrigin: '*',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    workspaceRoot: workspace,
    sharedRoot: path.join(dir, 'shared'),
    attachmentsRoot: attachments,
    screenshotsRoot: path.join(dir, 'screenshots'),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanup = async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { baseUrl: `http://127.0.0.1:${address.port}`, dir, workspace, attachments };
}

async function golem(baseUrl: string): Promise<string> {
  const created = await fetch(`${baseUrl}/v1/bots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Reader' }),
  });
  const { id } = (await created.json()) as { id: string };
  await fetch(`${baseUrl}/v1/bots/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agent: 'custom' }),
  });
  return id;
}

function send(baseUrl: string, botId: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function events(response: Response): Promise<ServerEvent[]> {
  return consumeSseBuffer(await response.text()).events;
}

function ackOf(all: ServerEvent[]): ChatMessage {
  const ack = all.find((event) => event.type === 'chat.ack');
  if (ack?.type !== 'chat.ack') {
    throw new Error('no ack');
  }
  return ack.userMessage;
}

function shown(all: ServerEvent[]): { prompt: string; images: { mimeType: string }[] } {
  const done = all.at(-1);
  if (done?.type !== 'chat.done') {
    throw new Error(`no reply: ${JSON.stringify(all)}`);
  }
  return JSON.parse(done.assistantMessage.content) as {
    prompt: string;
    images: { mimeType: string }[];
  };
}

const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');

describe('owner files in the chat (ADR 0163)', () => {
  it('stores the file, shows it on the message, copies it to the workspace, and names it', async () => {
    const { baseUrl, workspace } = await start();
    const botId = await golem(baseUrl);
    const all = await events(
      await send(baseUrl, botId, {
        content: 'SHOW summarise this',
        requestId: 'req-file',
        attachment: {
          name: 'Q3 notes.pdf',
          mimeType: 'application/pdf',
          dataBase64: pdf.toString('base64'),
        },
      }),
    );
    const message = ackOf(all);
    expect(message.attachments).toEqual([
      expect.objectContaining({ name: 'Q3 notes.pdf', kind: 'file', size: pdf.length }),
    ]);
    const [file] = message.attachments ?? [];
    const served = await fetch(`${baseUrl}/v1/attachments/${file?.id}?token=${file?.token}`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('application/pdf');
    expect(served.headers.get('content-disposition')).toMatch(/^inline; filename="Q3 notes.pdf"/);
    expect(Buffer.from(await served.arrayBuffer())).toEqual(pdf);
    const listed = (await (await fetch(`${baseUrl}/v1/bots/${botId}/messages`)).json()) as {
      messages: ChatMessage[];
    };
    expect(listed.messages.find((row) => row.id === message.id)?.attachments).toEqual([file]);

    const copy = path.join(
      path.resolve(workspace, botId),
      'owner-files',
      message.id,
      'Q3 notes.pdf',
    );
    expect(readFileSync(copy)).toEqual(pdf);
    const reply = shown(all);
    expect(reply.prompt).toContain(
      `The owner attached the file "Q3 notes.pdf" (application/pdf, ${pdf.length} bytes). It is saved at ${copy}; read it with your own tools when the message needs it.`,
    );
    expect(reply.images).toEqual([]);
  });

  it('serves a sound in pieces, as Safari asks for it (ADR 0265)', async () => {
    const { baseUrl } = await start();
    const botId = await golem(baseUrl);
    const sound = Buffer.from(Array.from({ length: 64 }, (_, index) => index));
    const all = await events(
      await send(baseUrl, botId, {
        content: 'SHOW listen',
        attachment: {
          name: 'briefing-2026-12-09.mp3',
          mimeType: 'audio/mpeg',
          dataBase64: sound.toString('base64'),
        },
      }),
    );
    const [file] = ackOf(all).attachments ?? [];
    const address = `${baseUrl}/v1/attachments/${file?.id}?token=${file?.token}`;

    const whole = await fetch(address);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('audio/mpeg');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await whole.arrayBuffer())).toEqual(sound);

    const probe = await fetch(address, { headers: { range: 'bytes=0-1' } });
    expect(probe.status).toBe(206);
    expect(probe.headers.get('content-range')).toBe('bytes 0-1/64');
    expect(probe.headers.get('content-length')).toBe('2');
    expect(probe.headers.get('content-type')).toBe('audio/mpeg');
    expect(Buffer.from(await probe.arrayBuffer())).toEqual(sound.subarray(0, 2));

    const rest = await fetch(address, { headers: { range: 'bytes=60-' } });
    expect(rest.status).toBe(206);
    expect(rest.headers.get('content-range')).toBe('bytes 60-63/64');
    expect(Buffer.from(await rest.arrayBuffer())).toEqual(sound.subarray(60));

    const past = await fetch(address, { headers: { range: 'bytes=64-' } });
    expect(past.status).toBe(416);
    expect(past.headers.get('content-range')).toBe('bytes */64');

    const wrong = await fetch(`${baseUrl}/v1/attachments/${file?.id}?token=${'0'.repeat(32)}`, {
      headers: { range: 'bytes=0-1' },
    });
    expect(wrong.status).toBe(404);
  });

  it('keeps a real image inline and sends it to the agent as an image', async () => {
    const { baseUrl, workspace } = await start();
    const botId = await golem(baseUrl);
    const all = await events(
      await send(baseUrl, botId, {
        content: 'SHOW look',
        attachment: {
          name: 'screen.png',
          mimeType: 'image/png',
          dataBase64: samplePng.toString('base64'),
        },
      }),
    );
    const message = ackOf(all);
    expect(message.attachments?.[0]?.kind).toBe('image');
    const [file] = message.attachments ?? [];
    const served = await fetch(`${baseUrl}/v1/attachments/${file?.id}?token=${file?.token}`);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('content-disposition')).toMatch(/^inline;/);
    expect(shown(all).images).toEqual([
      { mimeType: 'image/png', data: samplePng.toString('base64') },
    ]);
    expect(existsSync(path.join(workspace, botId, 'owner-files', message.id, 'screen.png'))).toBe(
      true,
    );
  });

  it('never trusts the extension or the named type to make an image', async () => {
    const { baseUrl } = await start();
    const botId = await golem(baseUrl);
    const all = await events(
      await send(baseUrl, botId, {
        content: 'SHOW fake',
        attachment: {
          name: 'fake.png',
          mimeType: 'image/png',
          dataBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
        },
      }),
    );
    expect(ackOf(all).attachments?.[0]?.kind).toBe('file');
    expect(shown(all).images).toEqual([]);
  });

  it('turns a name into one safe file name in the workspace', async () => {
    const { baseUrl, workspace } = await start();
    const botId = await golem(baseUrl);
    const all = await events(
      await send(baseUrl, botId, {
        content: 'SHOW odd',
        attachment: {
          name: '..hidden: <a>*?.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from('hello').toString('base64'),
        },
      }),
    );
    const message = ackOf(all);
    expect(message.attachments?.[0]?.name).toBe('..hidden: <a>*?.txt');
    expect(readdirSync(path.join(workspace, botId, 'owner-files', message.id))).toEqual([
      'hidden_ _a___.txt',
    ]);
  });

  it('refuses a bad name, an empty or bad body, too many bytes, or two attachments', async () => {
    const { baseUrl, attachments } = await start();
    const botId = await golem(baseUrl);
    const file = { name: 'a.txt', mimeType: 'text/plain', dataBase64: 'aGk=' };
    const refused = [
      { ...file, name: '../../etc/passwd' },
      { ...file, name: 'x'.repeat(81) },
      { ...file, name: '' },
      { ...file, dataBase64: '' },
      { ...file, dataBase64: '###' },
      { ...file, mimeType: 'not a type' },
      { ...file, dataBase64: Buffer.alloc(50 * 1024 * 1024 + 1).toString('base64') },
    ];
    for (const attachment of refused) {
      const response = await send(baseUrl, botId, { content: 'File', attachment });
      expect(response.status, attachment.name).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'invalid_attachment',
      );
    }
    const both = await send(baseUrl, botId, {
      content: 'File',
      attachment: file,
      screenshotPng: samplePng.toString('base64'),
    });
    expect(both.status).toBe(400);
    expect(existsSync(attachments) ? readdirSync(attachments) : []).toEqual([]);
  });

  it('takes several files in one message, each shown, stored, and copied under its own name (ADR 0225)', async () => {
    const { baseUrl, workspace } = await start();
    const botId = await golem(baseUrl);
    const png = {
      name: 'image.png',
      mimeType: 'image/png',
      dataBase64: samplePng.toString('base64'),
    };
    const all = await events(
      await send(baseUrl, botId, {
        content: 'SHOW compare these',
        attachments: [
          png,
          png,
          { name: 'Q3 notes.pdf', mimeType: 'application/pdf', dataBase64: pdf.toString('base64') },
        ],
      }),
    );
    const message = ackOf(all);
    expect(message.attachments).toEqual([
      expect.objectContaining({ name: 'image.png', kind: 'image' }),
      expect.objectContaining({ name: 'image.png', kind: 'image' }),
      expect.objectContaining({ name: 'Q3 notes.pdf', kind: 'file' }),
    ]);
    expect(new Set(message.attachments?.map((file) => file.id)).size).toBe(3);
    const listed = (await (await fetch(`${baseUrl}/v1/bots/${botId}/messages`)).json()) as {
      messages: ChatMessage[];
    };
    expect(listed.messages.find((row) => row.id === message.id)?.attachments).toHaveLength(3);
    const folder = path.join(workspace, botId, 'owner-files', message.id);
    expect(readdirSync(folder).sort()).toEqual(['Q3 notes.pdf', 'image (2).png', 'image.png']);
    const reply = shown(all);
    expect(reply.prompt).toContain(path.join(path.resolve(folder), 'image (2).png'));
    expect(reply.prompt).toContain('"Q3 notes.pdf"');
    expect(reply.images).toHaveLength(2);
  });

  it('refuses a list past 10 files, past 50 MB in all, beside a single file, or with a bad file, and stores none', async () => {
    const { baseUrl, attachments } = await start();
    const botId = await golem(baseUrl);
    const file = { name: 'a.txt', mimeType: 'text/plain', dataBase64: 'aGk=' };
    const half = Buffer.alloc(25.2 * 1024 * 1024).toString('base64');
    const refused = [
      Array.from({ length: 11 }, () => file),
      [
        { ...file, dataBase64: half },
        { ...file, dataBase64: half },
      ],
      [file, { ...file, name: '../x' }],
      [],
    ];
    for (const list of refused) {
      const response = await send(baseUrl, botId, { content: 'Files', attachments: list });
      expect(response.status, String(list.length)).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'invalid_attachment',
      );
    }
    const both = await send(baseUrl, botId, {
      content: 'Files',
      attachment: file,
      attachments: [file],
    });
    expect(both.status).toBe(400);
    expect(existsSync(attachments) ? readdirSync(attachments) : []).toEqual([]);
  });

  it('takes a whole 49 MB video in one body and refuses a 51 MB one in words', async () => {
    const { baseUrl } = await start();
    const botId = await golem(baseUrl);
    const megabyte = 1024 * 1024;
    const response = await send(baseUrl, botId, {
      content: 'File',
      attachment: {
        name: 'demo.mp4',
        mimeType: 'video/mp4',
        dataBase64: Buffer.alloc(49 * megabyte, 7).toString('base64'),
      },
    });
    expect(response.status).toBe(200);
    expect(ackOf(await events(response)).attachments?.[0]?.size).toBe(49 * megabyte);

    const over = await send(baseUrl, botId, {
      content: 'File',
      attachment: {
        name: 'long.mp4',
        mimeType: 'video/mp4',
        dataBase64: Buffer.alloc(51 * megabyte, 7).toString('base64'),
      },
    });
    expect(over.status).toBe(413);
    expect(await over.json()).toEqual({
      error: {
        code: 'body_too_large',
        message: 'The files are too large to send. Attach at most 50 MB in one message',
      },
    });
  });

  it('removes the stored file and the workspace copy with the message', async () => {
    const { baseUrl, workspace } = await start();
    const botId = await golem(baseUrl);
    const message = ackOf(
      await events(
        await send(baseUrl, botId, {
          content: 'SHOW keep',
          attachment: { name: 'n.txt', mimeType: 'text/plain', dataBase64: 'aGk=' },
        }),
      ),
    );
    const folder = path.join(workspace, botId, 'owner-files', message.id);
    expect(existsSync(folder)).toBe(true);
    const deleted = await fetch(`${baseUrl}/v1/bots/${botId}/messages/${message.id}`, {
      method: 'DELETE',
    });
    expect(deleted.status).toBe(204);
    expect(existsSync(folder)).toBe(false);
    const [file] = message.attachments ?? [];
    expect((await fetch(`${baseUrl}/v1/attachments/${file?.id}?token=${file?.token}`)).status).toBe(
      404,
    );
  });

  it('removes a retried file that found its message already stored', async () => {
    const { baseUrl, attachments } = await start();
    const botId = await golem(baseUrl);
    const body = {
      content: 'SHOW once',
      requestId: 'req-again',
      attachment: { name: 'n.txt', mimeType: 'text/plain', dataBase64: 'aGk=' },
    };
    const first = ackOf(await events(await send(baseUrl, botId, body)));
    const again = ackOf(await events(await send(baseUrl, botId, body)));
    expect(again.id).toBe(first.id);
    expect(again.attachments).toEqual(first.attachments);
    expect(readdirSync(attachments)).toHaveLength(2);
  });

  it('leaves a photo sent as screenshotPng as it was', async () => {
    const { baseUrl } = await start();
    const botId = await golem(baseUrl);
    const all = await events(
      await send(baseUrl, botId, {
        content: 'SHOW photo',
        screenshotPng: samplePng.toString('base64'),
      }),
    );
    const message = ackOf(all);
    expect(message.screenshotId).not.toBeNull();
    expect(message.attachments).toBeUndefined();
    expect(shown(all).prompt).not.toContain('The owner attached the file');
  });
});
